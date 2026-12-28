import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap } from '@codemirror/commands';
import { codeFolding, foldGutter, foldKeymap, foldService } from '@codemirror/language';
import { lintKeymap, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Annotation, EditorState, Prec, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  ViewPlugin,
} from '@codemirror/view';
import { tokenize, variablesOf } from '@core/designer/parse.mjs';
import { unescapeLines } from '../../clipboard';

// What people type most comes first
const COMMON = ['^XA', '^XZ', '^FO', '^FD', '^FS', '^A', '^BC', '^BQ', '^BY', '^CF', '^FB', '^GB', '^PQ'];
const LONG_LINE = 200; // characters, such as the data of an image
const fromOutside = Annotation.define(); // changes that the designer already knows

const COMMAND = Decoration.mark({ class: 'zpl-command' });
const COMMENT = Decoration.mark({ class: 'zpl-comment' });
const VARIABLE = Decoration.mark({ class: 'zpl-variable' });
const SELECTED = Decoration.mark({ class: 'zpl-selected' });

const tokensOf = StateField.define({
  create: (state) => tokenize(state.doc.toString()),
  update: (tokens, { docChanged, state }) => (docChanged ? tokenize(state.doc.toString()) : tokens),
});

// Only what is visible is colored, so that images do not make typing slow
const colors = (delimiters) =>
  ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = this.color(view);
      }

      update({ docChanged, viewportChanged, view }) {
        if (docChanged || viewportChanged) this.decorations = this.color(view);
      }

      color({ state, visibleRanges }) {
        const ranges = [];
        for (const { from, to } of visibleRanges) {
          for (const { start, end, name, code } of state.field(tokensOf)) {
            if (end < from || start > to) continue;
            const isComment = code === 'FX';
            ranges.push((isComment ? COMMENT : COMMAND).range(start, isComment ? end : start + name.length));
          }
          const text = state.sliceDoc(from, to);
          for (const name of variablesOf(text, delimiters)) {
            for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
              const start = text.lastIndexOf(delimiters.open, at);
              const end = text.indexOf(delimiters.close, at + name.length);
              const isVariable =
                start >= 0 &&
                end >= 0 &&
                !text.slice(start + delimiters.open.length, at).trim() &&
                !text.slice(at + name.length, end).trim();
              if (isVariable) ranges.push(VARIABLE.range(from + start, from + end + delimiters.close.length));
            }
          }
        }
        return Decoration.set(ranges, true);
      }
    },
    { decorations: (plugin) => plugin.decorations }
  );

const setSelected = StateEffect.define();
const selectedFields = StateField.define({
  create: () => Decoration.none,
  update: (marks, transaction) => {
    const effect = transaction.effects.find((other) => other.is(setSelected));
    if (!effect) return marks.map(transaction.changes);
    const { length } = transaction.newDoc;
    const ranges = effect.value.filter(({ start, end }) => start < end && end <= length);
    return Decoration.set(
      ranges.map(({ start, end }) => SELECTED.range(start, end)),
      true
    );
  },
  provide: (field) => EditorView.decorations.from(field),
});

// A label from ^XA to ^XZ, or what follows the command in a line that is very long
const folding = foldService.of((state, lineStart, lineEnd) => {
  const tokens = state.field(tokensOf);
  const first = tokens.findIndex(({ start, code }) => code === 'XA' && start >= lineStart && start <= lineEnd);
  const last = first < 0 ? null : tokens.slice(first).find(({ code }) => code === 'XZ');
  if (last && last.start > lineEnd) return { from: tokens[first].end, to: last.start };
  if (lineEnd - lineStart < LONG_LINE) return null;
  return { from: lineStart + 40, to: lineEnd };
});

function complete(context, { commands, delimiters }) {
  const { open, close } = delimiters;
  const before = context.state.sliceDoc(Math.max(context.pos - 60, 0), context.pos);
  const at = before.lastIndexOf(open);
  if (at >= 0 && /^\s*[\w.-]*$/.test(before.slice(at + open.length))) {
    const from = context.pos - (before.length - at - open.length);
    const names = variablesOf(context.state.doc.toString(), delimiters);
    const isClosed = context.state.sliceDoc(context.pos, context.pos + close.length) === close;
    return {
      from,
      options: names.map((name) => ({ label: name, type: 'variable', apply: isClosed ? name : name + close })),
    };
  }
  const word = context.matchBefore(/[\^~][A-Z0-9@]{0,2}/i);
  // A complete command needs no list, which would also take the next Enter
  if (!word || (word.text.length === 3 && commands.some(({ name }) => name === word.text.toUpperCase()))) return null;
  return {
    from: word.from,
    options: commands
      .filter(({ name, label }) => label && name[0] === word.text[0])
      .map(({ name, label }) => ({
        label: name,
        detail: label,
        boost: COMMON.includes(name) ? COMMON.length - COMMON.indexOf(name) : 0,
      })),
    validFor: /^[\^~][A-Z]?$/i,
  };
}

/** The part that differs between two texts, so that the caret and folded lines stay where they are. */
function difference(before, after) {
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before[from] === after[from]) from++;
  let same = 0;
  while (same < shorter - from && before.at(-1 - same) === after.at(-1 - same)) same++;
  return { from, to: before.length - same, insert: after.slice(from, after.length - same) };
}

/**
 * An editor for ZPL. ranges are marked: [{ start, end }]. problems are underlined, with offsets in this ZPL.
 * onCaret gets the offset of the caret, and the text when it moves. Undo and redo are those of the design.
 */
export default forwardRef(function ZplEditor(props, ref) {
  const { zpl, ranges, problems, delimiters } = props;
  const parent = useRef(null);
  const view = useRef(null);
  const current = useRef(props); // for what CodeMirror calls later
  current.current = props;

  useImperativeHandle(ref, () => ({
    /** Put the caret at an offset, and show it. */
    reveal: (offset) => {
      const anchor = Math.min(offset, view.current.state.doc.length);
      view.current.dispatch({ selection: { anchor }, scrollIntoView: true, annotations: fromOutside.of(true) });
      view.current.focus();
    },
  }));

  // Other delimiters color other text, which is rare enough to start again
  useEffect(() => {
    const run = (name) => () => {
      current.current[name]();
      return true;
    };
    const editor = new EditorView({
      parent: parent.current,
      doc: current.current.zpl,
      extensions: [
        Prec.highest(
          keymap.of([
            { key: 'Mod-z', run: run('onUndo'), shift: run('onRedo'), preventDefault: true },
            { key: 'Mod-y', run: run('onRedo'), preventDefault: true },
          ])
        ),
        EditorView.domEventHandlers({
          beforeinput: (event) => {
            const action = { historyUndo: 'onUndo', historyRedo: 'onRedo' }[event.inputType];
            if (!action) return false;
            event.preventDefault();
            return run(action)();
          },
        }),
        tokensOf,
        colors(delimiters),
        selectedFields,
        lineNumbers(),
        folding,
        codeFolding(),
        foldGutter(),
        drawSelection(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        highlightSelectionMatches(),
        search({ top: true }),
        EditorState.tabSize.of(2),
        EditorView.lineWrapping,
        EditorView.clipboardInputFilter.of(unescapeLines),
        EditorView.contentAttributes.of({ 'aria-label': 'ZPL of the label', spellcheck: 'false' }),
        autocompletion({ override: [(context) => complete(context, current.current)], icons: false }),
        keymap.of([...completionKeymap, ...foldKeymap, ...searchKeymap, ...lintKeymap, ...defaultKeymap]),
        EditorView.updateListener.of(({ docChanged, selectionSet, transactions, state, view: { hasFocus } }) => {
          if (transactions.some((transaction) => transaction.annotation(fromOutside))) return;
          const text = docChanged || selectionSet ? state.doc.toString() : null;
          if (docChanged) current.current.onChange(text);
          if (docChanged || (selectionSet && hasFocus)) current.current.onCaret(state.selection.main.head, text);
        }),
      ],
    });
    view.current = editor;
    return () => editor.destroy();
  }, [delimiters]);

  useEffect(() => {
    const { doc } = view.current.state;
    const before = doc.toString();
    if (before === zpl) return;
    view.current.dispatch({ changes: difference(before, zpl), annotations: fromOutside.of(true) });
  }, [zpl, delimiters]);

  // Show what is selected on the canvas
  const marks = ranges.map(({ start, end }) => `${start}-${end}`).join();
  useEffect(() => {
    const editor = view.current;
    const effects = [setSelected.of(ranges)];
    if (ranges.length && !editor.hasFocus) effects.push(EditorView.scrollIntoView(ranges[0].start, { y: 'nearest' }));
    editor.dispatch({ effects });
  }, [marks, zpl, delimiters]);

  // null while they are not known: the old ones stay until then
  useEffect(() => {
    if (!problems) return;
    const { length } = view.current.state.doc;
    const diagnostics = problems.map(({ start, end, severity, message }) => ({
      from: Math.min(start, length),
      to: Math.min(Math.max(end, start), length),
      severity,
      message,
    }));
    view.current.dispatch(setDiagnostics(view.current.state, diagnostics));
  }, [problems, delimiters]);

  return <div ref={parent} className="zpl-editor" onKeyDown={(event) => event.stopPropagation()} />;
});
