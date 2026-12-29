import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { matchColumns, parseCsv } from '@core/designer/csv.mjs';
import * as edit from '@core/designer/edit.mjs';
import { align, distribute, unionOf } from '@core/designer/geometry.mjs';
import { groupFields, regroup, ungroupFields, unitsOf, withGroups } from '@core/designer/groups.mjs';
import { fillText, parametersOf, parse, variablesOf } from '@core/designer/parse.mjs';
import { resizeField } from '@core/designer/properties.mjs';
import {
  checkable,
  describeSlot,
  formatOf,
  nextSlot,
  previewOfLabel,
  printable,
  recall,
  shiftsOf,
  slotName,
  slotsOf,
  toFormatPath,
} from '@core/designer/slots.mjs';
import { labelSizeDots } from '@core/label-size.mjs';
import { Prefixes } from '@core/prefixes.js';
import { listFiles, print } from '../../api';
import { useDesign, valuesOf } from '../../design';
import { attempt, useActivePrinter, useStore } from '../../store';
import { useCheck } from '../../useCheck';
import Canvas from './Canvas';
import DelimitersDialog from './DelimitersDialog';
import DocumentBar from './DocumentBar';
import { drawLabel } from './drawing';
import { readText, readZpl } from '../../files';
import FontDialog from './FontDialog';
import ImageDialog from './ImageDialog';
import { findElement, freePosition } from './insert';
import Inspector from './Inspector';
import LabelSettings from './LabelSettings';
import LinkDialog from './LinkDialog';
import NewDialog from './NewDialog';
import SidePanel from './SidePanel';
import StatusBar, { showPoint } from './StatusBar';
import TabBar from './TabBar';
import TableDialog from './TableDialog';
import { fromTemplate, TEMPLATES } from './templates';
import TooLarge from './TooLarge';
import { useItems } from './useItems';
import VariablesPanel from './VariablesPanel';
import ZplPane from './ZplPane';

const EMPTY_LABEL = '^XA\n^CI28\n^XZ\n';
const ARROWS = [
  ['ArrowUp', 0, -1],
  ['ArrowRight', 1, 0],
  ['ArrowDown', 0, 1],
  ['ArrowLeft', -1, 0],
];
const FONT_FILE = /\.(?:TTF|TTE|OTF|FNT)$/;

// ZPL with the usual prefixes, which is what the designer can read and write
const withUsualPrefixes = (zpl) => new Prefixes().normalize(zpl);

let clipboard = []; // the ZPL of copied elements

const isTyping = ({ target }) =>
  target.matches?.('input, textarea, select') || target.isContentEditable || !!document.querySelector('dialog[open]');

export default function DesignerTab() {
  const printer = useActivePrinter();
  const density = parseInt(printer.density, 10) || 8;
  const paper = labelSizeDots(printer);
  const design = useDesign();
  const { selection, setZpl, showsZpl, delimiters } = design;
  const notify = useStore((state) => state.notify);
  const [dialog, setDialog] = useState(null); // { type } of the one that is open
  const [scale, setScale] = useState(1);
  const [stored, setStored] = useState({ version: 0, fonts: [] }); // on the printer
  const resizing = useRef(null);
  const inputs = { zpl: useRef(null), image: useRef(null), table: useRef(null) };
  const typed = design.zpl ?? '';
  // Until the first change on the canvas, the design can have other prefixes than what is read here
  const { zpl, toOriginal: toTyped } = useMemo(() => withUsualPrefixes(typed), [typed]);
  const values = useMemo(() => valuesOf(design), [design.values, design.table]);

  // The first visit starts with something to look at
  useEffect(() => {
    if (useDesign.getState().zpl === null) design.open(fromTemplate(TEMPLATES[0], density, paper));
  }, []);

  const readStored = useCallback(
    () =>
      listFiles(printer.id).then(
        (files) =>
          setStored(({ version }) => ({
            version: version + 1,
            fonts: files.map((file) => file.name).filter((name) => FONT_FILE.test(name)),
          })),
        () => {} // without the list, their paths can still be typed
      ),
    [printer.id]
  );
  useEffect(() => {
    readStored();
  }, [readStored]);

  const labels = useMemo(() => parse(zpl, { density }), [zpl, density]);
  const labelNumber = Math.max(Math.min(design.labelNumber, labels.length - 1), 0);
  // Without a label, there is an empty one as soon as something is added or set
  const base = labels.length ? zpl : zpl + EMPTY_LABEL;
  const label = labels[labelNumber] ?? parse(base, { density })[0];
  const { fields } = label;
  const allFields = labels.flatMap((each) => each.fields); // a value of ^FN counts for its number on every label
  const size = { width: label.width ?? paper.width, height: label.length ?? paper.height };
  const variables = variablesOf(zpl, delimiters);
  const copies = parseInt(parametersOf(label.tokens, 'PQ')[0], 10) || 1;
  const fillable = [...variables.map((name) => ({ name, label: name })), ...slotsOf(labels)];
  const path = formatOf(label);
  const { text: checked, toOriginal } = useMemo(() => checkable(zpl, values, delimiters), [zpl, values, delimiters]);
  const found = useCheck(printer, checked);
  // Their places in the ZPL with the variables. Only when they change, because the editor underlines them.
  const [problems, setProblems] = useState(null);
  useEffect(() => {
    setProblems(
      found?.map((problem) => {
        const [start, end] = [problem.start, problem.end].map((offset) => toTyped(toOriginal(offset)));
        return { ...problem, start, end };
      }) ?? null
    );
  }, [found]);

  const drawnFor = { opened: design.opened, files: stored.version };
  const items = useItems({ printer, fields, size, values, delimiters, drawnFor });
  const selected = items.filter(({ field }) => selection.includes(field.index)); // in the order in which they print
  const chosen = selected.map(({ field }) => field);

  const mm = (value) => Math.max(Math.round(value * density), 1);

  const storeIt = (text) => {
    const current = parse(text, { density })[labelNumber];
    if (!current || formatOf(current)) return text;
    const name = design.name.replace(/[^\w-]+/g, '').slice(0, 8);
    return edit.setFormat(text, current, toFormatPath(name || 'LABEL'));
  };

  // A field that is filled in later only makes sense in a label that the printer stores, or that recalls such a one
  const withFormat = (text) => (label.tokens.some(({ code }) => code === 'XF') ? text : storeIt(text));

  const addZpl = (commands, at, { needsFormat } = {}) => {
    const finish = needsFormat ? withFormat : (text) => text;
    const boxes = items.map(({ box }) => box);
    const position = at ?? freePosition(boxes, size, mm);
    setZpl(finish(edit.addField(base, label, commands, position)), { selection: [fields.length] });
  };
  const add = (id, at) => {
    const element = findElement(id);
    if (element.zpl) addZpl(element.zpl({ mm, slot: nextSlot(allFields), ...size }), at, element);
    else if (id === 'image') inputs.image.current.click();
    else setDialog({ type: id });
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
    const next = edit.pasteFields(base, label, regroup(copied, fields), { dx: mm(2), dy: mm(2) });
    setZpl(next, { selection: copied.map((_, i) => fields.length + i) });
  };

  // Groups are aligned as one element
  const units = unitsOf(fields, chosen);
  const moveUnits = (movesOf) => {
    const moves = movesOf(units.map((unit) => unionOf(unit.map((i) => selected[i].box))));
    move(chosen.map((_, i) => moves[units.findIndex((unit) => unit.includes(i))]));
  };
  // The ZPL of a resized image takes a moment. Resolves to whether it changed something.
  const setZplLater = async (promise) => {
    let next = zpl;
    await attempt(async () => (next = await promise), 'Not resized');
    if (next === zpl || useDesign.getState().zpl !== design.zpl) return false;
    setZpl(next);
    return true;
  };
  // What a field printed becomes the first value of it, and the other way round
  const setSlot = (property, isOn) => {
    const [field] = chosen;
    if (!isOn) {
      const content = values[slotName(field.slot.number)] ?? '';
      setZpl(property.set(zpl, field, false, { content, delimiters }));
      return;
    }
    const content = edit.readContent(field, delimiters);
    const [variable] = variablesOf(content, delimiters);
    const prompt = variable && content === `${delimiters.open}${variable}${delimiters.close}` ? variable : '';
    const value = fillText(content, values, delimiters);
    design.change({
      zpl: withFormat(property.set(zpl, field, true, { fields: allFields, prompt })),
      values: { ...design.values, [slotName(nextSlot(allFields))]: value === content && prompt ? '' : value },
    });
  };
  const actions = {
    setProperty: (property, value, box) => {
      if (property.id === 'slot') return setSlot(property, value);
      const next = property.set(zpl, chosen[0], value, { width: box.width, delimiters });
      if (next instanceof Promise) return setZplLater(next);
      const kind = `${property.id} ${chosen[0].index}`;
      const [old, now] = [chosen[0].slot?.number, value].map(slotName);
      // The value stays with the field when its number changes
      if (property.id !== 'slotNumber' || !design.values[old] || design.values[now]) return setZpl(next, { kind });
      return design.change({ zpl: next, values: { ...design.values, [now]: design.values[old] } }, { kind });
    },
    align: (side) => moveUnits((boxes) => align(boxes, side, { x: 0, y: 0, ...size })),
    distribute: (axis) => moveUnits((boxes) => distribute(boxes, axis)),
    countUnits: () => units.length,
    group: () => setZpl(groupFields(zpl, fields, chosen)),
    ungroup: () => setZpl(ungroupFields(zpl, chosen)),
    selectGroup: () => design.select(withGroups(fields, selection)),
    setStored: (isStored) => setZpl(isStored ? storeIt(base) : edit.setFormat(zpl, label, null)),
    setFormat: (next) => setZpl(edit.setFormat(zpl, label, next), { kind: 'format' }),
    duplicate: () => paste(chosen.map(edit.copyField)),
    remove: () => setZpl(edit.removeFields(zpl, fields, chosen), { selection: [] }),
    reorder: (step) => {
      const next = chosen[0].index + step;
      if (fields[next]) setZpl(edit.reorderField(zpl, label, chosen[0], step), { selection: [next] });
    },
    setSize: ({ width, height }) => {
      let result = base;
      const set = (code, value) => {
        result = edit.setLabelCommand(result, parse(result, { density })[labelNumber], code, value);
      };
      // Both, because half a size would be mixed with that of another printer
      set('LL', height ?? size.height);
      set('PW', width ?? size.width);
      setZpl(result, { kind: 'size' });
    },
    setCopies: (count) => setZpl(edit.setCopies(base, label, count), { kind: 'copies' }),
  };

  // Each step starts from the ZPL before the drag, so that rounding does not add up
  const resize = ({ index, handle, drawn }, { dx, dy }) => {
    resizing.current ??= { zpl, fields };
    const { zpl: before, fields: fieldsBefore } = resizing.current;
    const next = resizeField(before, fieldsBefore, fieldsBefore[index], handle, { dx, dy, drawn });
    if (fieldsBefore[index].kind === 'image') return setZplLater(Promise.resolve(next));
    return setZpl(next, { kind: 'resize' });
  };

  // Where the text of the selected element is typed
  const editText = ({ slot }) => {
    const input =
      document.getElementById('property-content') ?? document.getElementById(`value-${slotName(slot?.number)}`);
    input?.select();
  };

  const send = async () => {
    let reply;
    const done = await attempt(
      async () => (reply = await print(printer.id, printable(zpl, [values], delimiters))),
      'Not printed'
    );
    if (!done) return;
    if (path) notify(`${printer.name} stored ${path} and printed it`, 'success');
    else notify(reply ? `Sent to ${printer.name}, which replied` : `Sent to ${printer.name}`, 'success');
  };
  const openDesign = (opened) => {
    design.open(opened);
    setDialog(null);
  };
  const openTable = async (file) => {
    const { columns, rows } = parseCsv(await readText(file));
    if (!rows.length) {
      notify(`${file.name} needs the names of the columns in the first row, and values below`, 'error');
      return;
    }
    design.setTable({ fileName: file.name, columns, rows, mapping: matchColumns(fillable, columns), row: 0 });
    setDialog({ type: 'table' });
  };
  const openFile = async (file) => {
    if (/^image\//.test(file.type)) setDialog({ type: 'image', file });
    else if (/\.(?:csv|tsv)$/i.test(file.name)) {
      if (fillable.length) await openTable(file);
      else notify('This label has no variables for the values of a table', 'warning');
    } else {
      const { zpl: text, warning } = await readZpl(file);
      if (!parse(withUsualPrefixes(text).zpl).length) notify(`There is no label in ${file.name}`, 'error');
      else {
        openDesign({ name: file.name.replace(/\.[^.]*$/, ''), zpl: text, isSaved: !warning });
        if (warning) notify(`${file.name} ${warning}`, 'warning');
      }
    }
  };
  const chooseFile =
    (open) =>
    async ({ target }) => {
      const [file] = target.files;
      target.value = ''; // so that the same file can be opened again
      if (file) await attempt(() => open(file), 'Not opened');
    };
  const dropFiles = async (event) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    for (const file of event.dataTransfer.files) await attempt(() => openFile(file), 'Not opened');
  };

  useEffect(() => {
    const handleKey = (event) => {
      if (isTyping(event)) return;
      const { key, shiftKey } = event;
      const withCtrl = event.ctrlKey || event.metaKey;
      const direction = ARROWS.findIndex(([name]) => name === key);
      const shortcuts = {
        z: () => (shiftKey ? design.redo() : design.undo()),
        y: design.redo,
        a: () => design.select(fields.map(({ index }) => index)),
        d: () => chosen.length && actions.duplicate(),
        g: () => {
          if (shiftKey) actions.ungroup();
          else if (chosen.length > 1) actions.group();
        },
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
      else if (direction >= 0 && chosen.length) {
        // On a turned label, up is another side of it
        const [, x, y] = ARROWS[(direction - design.rotation + ARROWS.length) % ARROWS.length];
        const step = shiftKey ? mm(1) : 1;
        run = () =>
          move(
            chosen.map(() => ({ dx: x * step, dy: y * step })),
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

  // Select the field at an offset in the ZPL, which can be newer than what is shown
  const selectAt = (offset, text = typed) => {
    const { zpl: usual, toOriginal: toText } = withUsualPrefixes(text);
    const all = usual === zpl ? labels : parse(usual, { density });
    const contains = ({ start, end }) => offset >= toText(start) && offset <= toText(end);
    const number = all.findIndex(contains);
    if (number < 0) return;
    if (number !== labelNumber) design.showLabel(number);
    const field = all[number].fields.find(contains);
    design.select(field ? [field.index] : []);
  };

  const updateScale = useCallback((value) => setScale(value), []);
  const closeDialog = () => setDialog(null);

  return (
    <div
      className="designer"
      onDragOver={(event) => event.dataTransfer.types.includes('Files') && event.preventDefault()}
      onDrop={dropFiles}
    >
      <TabBar />
      <TooLarge />
      <DocumentBar
        items={items}
        onDraw={() =>
          drawLabel(printer.id, previewOfLabel(base, labelNumber, values, delimiters), size, design.rotation)
        }
        onNew={() => setDialog({ type: 'new' })}
        onLink={() => setDialog({ type: 'link' })}
        onPrint={send}
      />

      <div className="designer-body">
        <SidePanel items={items} onAdd={add}>
          <VariablesPanel
            variables={fillable}
            onOpenTable={() => inputs.table.current.click()}
            onCheckTable={() => setDialog({ type: 'table' })}
            onDelimiters={() => setDialog({ type: 'delimiters' })}
          />
        </SidePanel>
        <div className="designer-stage">
          <Canvas
            size={size}
            density={density}
            items={items}
            onMove={({ dx, dy }) => move(chosen.map(() => ({ dx, dy })))}
            onResize={resize}
            onResized={() => (resizing.current = null)}
            onDrop={add}
            onEdit={editText}
            onScale={updateScale}
            onPoint={showPoint}
          />
          <StatusBar
            size={size}
            density={density}
            selected={selected.length === 1 ? selected[0] : null}
            labels={labels}
            shifts={shiftsOf(label)}
            labelNumber={labelNumber}
            scale={scale}
            problems={problems}
          />
          {showsZpl && (
            <ZplPane
              key={design.id}
              zpl={typed}
              usual={zpl}
              ranges={chosen.map(({ start, end }) => ({ start: toTyped(start), end: toTyped(end) }))}
              problems={problems}
              onCaret={selectAt}
              onProblem={({ start }) => selectAt(start)}
            />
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
              fonts={stored.fonts}
            />
          ) : (
            <LabelSettings
              printer={printer}
              size={size}
              paper={paper}
              copies={copies}
              format={
                path && {
                  path,
                  zpl: recall(label, values, describeSlot),
                }
              }
              density={density}
              actions={actions}
            />
          )}
        </aside>
      </div>

      <input
        ref={inputs.zpl}
        type="file"
        aria-label="ZPL file"
        className="hidden"
        accept=".zpl,.txt,.prn,.raw,.lbl"
        onChange={chooseFile(openFile)}
      />
      <input
        ref={inputs.image}
        type="file"
        aria-label="Image file"
        className="hidden"
        accept="image/*"
        onChange={chooseFile(async (file) => setDialog({ type: 'image', file }))}
      />
      <input
        ref={inputs.table}
        type="file"
        aria-label="Table file"
        className="hidden"
        accept=".csv,.tsv,.txt"
        onChange={chooseFile(openTable)}
      />
      {dialog?.type === 'new' && (
        <NewDialog
          printer={printer}
          density={density}
          size={paper}
          onOpen={openDesign}
          onOpenFile={() => inputs.zpl.current.click()}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'image' && (
        <ImageDialog
          file={dialog.file}
          density={density}
          maxWidth={size.width}
          onAdd={(command) => {
            addZpl(`${command}^FS`);
            closeDialog();
          }}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'font' && (
        <FontDialog
          printer={printer}
          fonts={stored.fonts}
          onStored={readStored}
          onAdd={(path) => {
            addZpl(`^A@N,${mm(5)},,${path}^FDText^FS`);
            closeDialog();
          }}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'link' && <LinkDialog density={density} onClose={closeDialog} />}
      {dialog?.type === 'delimiters' && <DelimitersDialog onClose={closeDialog} />}
      {dialog?.type === 'table' && design.table && (
        <TableDialog printer={printer} zpl={zpl} variables={fillable} onClose={closeDialog} />
      )}
    </div>
  );
}
