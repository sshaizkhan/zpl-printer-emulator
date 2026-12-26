import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle,
  Code,
  Copy,
  Download,
  FilePlus,
  Magnet,
  Maximize,
  Minus,
  Plus,
  Printer,
  Redo2,
  Undo2,
} from 'lucide-react';
import * as edit from '@core/designer/edit.mjs';
import { align, distribute } from '@core/designer/geometry.mjs';
import { fillIn, parametersOf, parse, variablesOf } from '@core/designer/parse.mjs';
import { resizeField } from '@core/designer/properties.mjs';
import { labelSizeDots } from '@core/label-size.mjs';
import { print } from '../../api';
import { copyText } from '../../clipboard';
import { useDesign } from '../../design';
import { attempt, useActivePrinter, useStore } from '../../store';
import { useCheck } from '../../useCheck';
import Problems from '../panels/Problems';
import Canvas, { limitZoom } from './Canvas';
import ImageDialog from './ImageDialog';
import { ELEMENTS, freePosition } from './insert';
import Inspector, { IconButton } from './Inspector';
import LabelSettings from './LabelSettings';
import NewDialog from './NewDialog';
import SidePanel from './SidePanel';
import { fromTemplate, TEMPLATES } from './templates';
import { fromDots } from './units';
import { usePieces } from './usePieces';
import ZplEditor from './ZplEditor';

const NO_LABEL = { start: 0, end: 0, insertAt: 0, tokens: [], fields: [] };
const PLACEHOLDER_SIZE = 24; // dots, of a field that prints nothing
const ZOOM_STEP = 1.25;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

let clipboard = []; // the ZPL of copied elements

const isTyping = ({ target }) =>
  target.matches?.('input, textarea, select') || !!document.querySelector('dialog[open]');

export default function DesignerTab() {
  const printer = useActivePrinter();
  const density = parseInt(printer.density, 10) || 8;
  const paper = labelSizeDots(printer);
  const design = useDesign();
  const { name, values, selection, setZpl, showsZpl } = design;
  const notify = useStore((state) => state.notify);
  const [dialog, setDialog] = useState(null); // new, or the picture to add with its position
  const [scale, setScale] = useState(1);
  const [labelNumber, setLabelNumber] = useState(0);
  const resizing = useRef(null);
  const fileInput = useRef(null);
  const imageInput = useRef(null);
  const zpl = design.zpl ?? '';

  // The first visit starts with something to look at
  useEffect(() => {
    if (useDesign.getState().zpl === null) useDesign.setState(fromTemplate(TEMPLATES[0], density, paper));
  }, []);

  const labels = parse(zpl, { density });
  const label = labels[Math.min(labelNumber, labels.length - 1)] ?? NO_LABEL;
  const { fields } = label;
  const size = { width: label.width ?? paper.width, height: label.length ?? paper.height };
  const variables = variablesOf(zpl);
  const copies = parseInt(parametersOf(label.tokens, 'PQ')[0], 10) || 1;
  const filled = fillIn(zpl, values);
  const problems = useCheck(printer, filled);

  const pieces = usePieces(
    printer.id,
    printer.density,
    fields.map((field) => fillIn(field.zpl, values)),
    fields,
    size,
    design.opened
  );
  const items = fields.map((field, i) => {
    const { piece, dx, dy } = pieces[i];
    const error = piece?.error;
    const isDrawn = piece && !error;
    const box = isDrawn
      ? { x: piece.x + dx, y: piece.y + dy, width: piece.width, height: piece.height }
      : { x: field.x, y: field.y, width: PLACEHOLDER_SIZE, height: PLACEHOLDER_SIZE };
    const [first, second, third] = parametersOf(field.tokens, 'GB').map(Number);
    const thickness = { box: third || 1, circle: Number(parametersOf(field.tokens, 'GC')[1]) || 1 }[field.kind];
    const isFilled = field.kind === 'box' && Math.min(first, second) <= 2 * thickness;
    return {
      field,
      box,
      piece: isDrawn ? piece : null,
      isEmpty: piece === null,
      error,
      hollow: thickness && !isFilled ? thickness : 0,
    };
  });
  const selected = selection.map((index) => items[index]).filter(Boolean);
  const chosen = selected.map(({ field }) => field);

  const mm = (value) => Math.max(Math.round(value * density), 1);

  const addZpl = (commands, at) => {
    const position =
      at ??
      freePosition(
        items.map(({ box }) => box),
        size,
        mm
      );
    const text = `^FO${position.x},${position.y}${commands}`;
    if (!labels.length) setZpl(`${zpl}^XA\n^CI28\n${text}\n^XZ\n`, { selection: [0] });
    else setZpl(edit.addFields(zpl, label, [text]), { selection: [fields.length] });
  };
  const add = (id, at) => {
    const element = ELEMENTS.find((other) => other.id === id);
    if (element.zpl) addZpl(element.zpl({ mm, ...size }), at);
    else imageInput.current.click();
  };

  const move = (moves, kind) =>
    setZpl(
      edit.moveFields(
        zpl,
        chosen.map((field, i) => ({ field, ...moves[i] }))
      ),
      { kind }
    );
  const paste = (copied) => {
    if (!copied.length) return;
    // A little further, so that they do not cover the originals
    const shifted = copied.map((text) => {
      const [{ fields: only }] = parse(`^XA${text}^XZ`, { density });
      return edit.moveFields(`^XA${text}^XZ`, [{ field: only[0], dx: mm(2), dy: mm(2) }]).slice(3, -3);
    });
    setZpl(edit.addFields(zpl, label, shifted), { selection: shifted.map((_, i) => fields.length + i) });
  };

  const actions = {
    setProperty: (property, value, box) =>
      setZpl(property.set(zpl, chosen[0], value, { fields, width: box.width }), {
        kind: `${property.id} ${chosen[0].index}`,
      }),
    align: (side) =>
      move(
        align(
          selected.map(({ box }) => box),
          side,
          { x: 0, y: 0, ...size }
        )
      ),
    distribute: (axis) =>
      move(
        distribute(
          selected.map(({ box }) => box),
          axis
        )
      ),
    duplicate: () => paste(chosen.map(edit.copyField)),
    remove: () => setZpl(edit.removeFields(zpl, fields, chosen), { selection: [] }),
    reorder: (step) => {
      const next = chosen[0].index + step;
      if (fields[next]) setZpl(edit.reorderField(zpl, fields, chosen[0], step), { selection: [next] });
    },
    setSize: ({ width, height }) => {
      let result = zpl;
      const set = (code, value) => {
        const current = parse(result, { density })[labels.indexOf(label)];
        if (current) result = edit.setLabelCommand(result, current, code, value);
      };
      // Both, because half a size would be mixed with that of another printer
      set('LL', height ?? size.height);
      set('PW', width ?? size.width);
      setZpl(result, { kind: 'size' });
    },
    setCopies: (count) => setZpl(edit.setLabelCommand(zpl, label, 'PQ', count > 1 ? count : null), { kind: 'copies' }),
  };

  // Each step starts from the ZPL before the drag, so that rounding does not add up
  const resize = ({ index, handle, drawn }, { dx, dy }) => {
    resizing.current ??= { zpl, fields };
    const { zpl: before, fields: fieldsBefore } = resizing.current;
    setZpl(resizeField(before, fieldsBefore, fieldsBefore[index], handle, { dx, dy, drawn }), { kind: 'resize' });
  };

  const send = async () => {
    let reply;
    const done = await attempt(async () => (reply = await print(printer.id, filled)), 'Not printed');
    if (done) notify(reply ? `Sent to ${printer.name}, which replied` : `Sent to ${printer.name}`, 'success');
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([zpl], { type: 'text/plain' }));
    const fileName = `${(name || 'label').trim().replace(/[^\p{L}\p{N}._-]+/gu, '-')}.zpl`;
    Object.assign(document.createElement('a'), { href: url, download: fileName }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const openDesign = (opened) => {
    design.open(opened);
    design.setZoom(null);
    setLabelNumber(0);
    setDialog(null);
  };
  const openFile = async ({ target }) => {
    const [file] = target.files;
    target.value = ''; // so that the same file can be opened again
    if (!file) return;
    const text = await file.text();
    if (!parse(text).length) notify(`There is no label in ${file.name}`, 'error');
    else openDesign({ name: file.name.replace(/\.[^.]*$/, ''), zpl: text });
  };

  useEffect(() => {
    const handleKey = (event) => {
      if (isTyping(event)) return;
      const { key, shiftKey } = event;
      const withCtrl = event.ctrlKey || event.metaKey;
      const arrow = ARROWS[key];
      const shortcuts = {
        z: () => (shiftKey ? design.redo() : design.undo()),
        y: design.redo,
        a: () => design.select(fields.map(({ index }) => index)),
        d: () => chosen.length && actions.duplicate(),
        c: () => (clipboard = chosen.map(edit.copyField)),
        x: () => {
          clipboard = chosen.map(edit.copyField);
          actions.remove();
        },
        v: () => paste(clipboard),
      };
      let run = null;
      if (withCtrl) {
        // Selected text on the page is copied by the browser
        if (/^[cx]$/i.test(key) && !chosen.length) return;
        run = shortcuts[key.toLowerCase()];
      } else if ((key === 'Delete' || key === 'Backspace') && chosen.length) run = actions.remove;
      else if (key === 'Escape' && chosen.length) run = () => design.select([]);
      else if (arrow && chosen.length) {
        const step = shiftKey ? mm(1) : 1;
        run = () =>
          move(
            chosen.map(() => ({ dx: arrow[0] * step, dy: arrow[1] * step })),
            'nudge'
          );
      }
      if (!run) return;
      event.preventDefault();
      run();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  });

  // The problems are those of the filled in ZPL, where the same fields stand elsewhere
  const selectProblem = ({ start }) => {
    const found = parse(filled, { density }).flatMap((other, i) => other.fields.map((field) => ({ field, i })));
    const match = found.find(({ field }) => start >= field.start && start <= field.end);
    if (!match) return;
    setLabelNumber(match.i);
    design.select([match.field.index]);
  };
  const selectAt = (caret) => {
    const number = labels.findIndex(({ start, end }) => caret >= start && caret <= end);
    if (number < 0) return;
    if (labels[number] !== label) setLabelNumber(number);
    const field = labels[number].fields.find(({ start, end }) => caret >= start && caret <= end);
    design.select(field ? [field.index] : []);
  };

  const updateScale = useCallback((value) => setScale(value), []);
  const zoomBy = (factor) => design.setZoom(limitZoom(scale * factor));
  const { unit } = design;
  const show = (dots) => fromDots(dots, unit, density);
  const ProblemIcon = problems?.length ? AlertTriangle : CheckCircle;

  return (
    <div className="designer">
      <div className="flex flex-none flex-wrap items-center gap-x-1 gap-y-1 border-b border-line bg-surface px-3 py-1.5">
        <button onClick={() => setDialog({ type: 'new' })} className="btn h-8 px-2.5">
          <FilePlus size={16} /> New
        </button>
        <button onClick={save} title="Save as a ZPL file" className="btn h-8 px-2.5">
          <Download size={16} /> Save
        </button>
        <input
          aria-label="Name"
          value={name}
          placeholder="Untitled label"
          onChange={({ target }) => design.change({ name: target.value }, { kind: 'name' })}
          className="h-8 w-40 rounded-md bg-transparent px-2 font-medium hover:bg-sunken focus:bg-sunken focus:outline-none"
        />
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton icon={Undo2} label="Undo (Ctrl + Z)" disabled={!design.past.length} onClick={design.undo} />
        <IconButton icon={Redo2} label="Redo (Ctrl + Y)" disabled={!design.future.length} onClick={design.redo} />

        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => copyText(zpl)} title="Copy the ZPL, with its variables" className="btn h-8 px-2.5">
            <Copy size={16} /> Copy ZPL
          </button>
          <button onClick={send} disabled={!fields.length} className="btn btn-primary h-8">
            <Printer size={16} /> Print
          </button>
        </div>
      </div>

      <div className="designer-body">
        <SidePanel items={items} variables={variables} onAdd={add} />
        <div className="designer-stage">
          <Canvas
            size={size}
            density={density}
            items={items}
            onMove={({ dx, dy }) => move(chosen.map(() => ({ dx, dy })))}
            onResize={resize}
            onResized={() => (resizing.current = null)}
            onDrop={add}
            onEdit={() => document.getElementById('property-content')?.select()}
            onScale={updateScale}
          />
          <div className="flex h-9 flex-none items-center gap-1 border-t border-line bg-surface px-2 text-xs text-muted">
            <span className="truncate px-1 tabular-nums">
              {selected.length === 1 && selected[0].piece
                ? `${show(selected[0].box.width)} x ${show(selected[0].box.height)} ${unit}`
                : `${show(size.width)} x ${show(size.height)} ${unit}, ${density} dots/mm`}
            </span>
            {labels.length > 1 && (
              <select
                aria-label="Label"
                value={labels.indexOf(label)}
                onChange={({ target }) => {
                  setLabelNumber(Number(target.value));
                  design.select([]);
                }}
                className="rounded bg-sunken px-1.5 py-1 text-ink"
              >
                {labels.map((_, i) => (
                  <option key={i} value={i}>
                    Label {i + 1} of {labels.length}
                  </option>
                ))}
              </select>
            )}
            <div className="ml-auto flex items-center">
              <IconButton
                icon={Magnet}
                label="Snap to other elements"
                aria-pressed={design.snaps}
                onClick={() => design.toggle('snaps')}
              />
              <IconButton icon={Minus} label="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)} />
              <button
                onClick={() => design.setZoom(1)}
                title="Show one pixel for each dot"
                className="w-11 text-center tabular-nums hover:text-ink"
              >
                {Math.round(scale * 100)}%
              </button>
              <IconButton icon={Plus} label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)} />
              <IconButton icon={Maximize} label="Show the whole label" onClick={() => design.setZoom(null)} />
              <button
                onClick={() => design.toggle('showsZpl')}
                aria-pressed={showsZpl}
                className="btn ml-1 h-7 px-2 text-xs"
                title="Show the ZPL"
              >
                <Code size={15} /> ZPL
                {problems && (
                  <ProblemIcon
                    size={14}
                    className={problems.length ? 'text-warn' : 'text-ok'}
                    aria-label={`${problems.length} problems`}
                  />
                )}
              </button>
            </div>
          </div>
          {showsZpl && (
            <div className="designer-zpl">
              <ZplEditor
                zpl={zpl}
                ranges={chosen}
                onChange={(text) => setZpl(text, { kind: 'typing', selection: [] })}
                onCaret={selectAt}
              />
              {problems?.length > 0 && (
                <div className="w-72 flex-none overflow-y-auto border-l border-line p-3">
                  <Problems problems={problems} onSelect={selectProblem} />
                </div>
              )}
            </div>
          )}
        </div>
        <aside aria-label="Properties" className="designer-inspector">
          {selected.length ? (
            <Inspector
              key={selection.join()}
              items={selected}
              actions={actions}
              density={density}
              variables={variables}
            />
          ) : (
            <LabelSettings
              printer={printer}
              size={size}
              paper={paper}
              copies={copies}
              density={density}
              actions={actions}
            />
          )}
        </aside>
      </div>

      <input ref={fileInput} type="file" className="hidden" accept=".zpl,.txt,.prn,.raw,.lbl" onChange={openFile} />
      <input
        ref={imageInput}
        type="file"
        className="hidden"
        accept="image/*"
        onChange={({ target }) => {
          if (target.files[0]) setDialog({ type: 'image', file: target.files[0] });
          target.value = '';
        }}
      />
      {dialog?.type === 'new' && (
        <NewDialog
          printer={printer}
          density={density}
          size={paper}
          onOpen={openDesign}
          onOpenFile={() => fileInput.current.click()}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'image' && (
        <ImageDialog
          file={dialog.file}
          density={density}
          maxWidth={size.width}
          onAdd={(command) => {
            addZpl(`${command}^FS`);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
