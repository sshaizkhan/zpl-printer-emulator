/** Changes to the ZPL of a design. All return the new ZPL, and leave the rest of it as it was. */
import { CONTENT, SETUP } from '../tokens.js';
import { BARCODES, isTurnable } from './barcodes.mjs';
import { newLines, QR_PREFIX, writeData } from './data.mjs';
import {
  barcodeOf,
  dataOf,
  DELIMITERS,
  isBlock,
  parametersOf,
  parse,
  replaceWithOffsets,
  tokenize,
  variablesOf,
} from './parse.mjs';
import { defaultSettings, followAll, inUnit, transition } from './settings.mjs';
import { slotToken } from './slots.mjs';

const DATA = /^(?:F[DV]|SN)$/;
const LENGTHS = /^(?:PW|LL)$/;
const NUMERIC = /^B[E8U912KR]$/; // barcodes

const apply = (zpl, edits) => replaceWithOffsets(zpl, edits).text;

// An array of parameters without the empty ones at the end
const join = (values) =>
  Array.from(values, (value) => value ?? '')
    .join(',')
    .replace(/,+$/, '');

/** Change some parameters of a command of a field: { 0: 'N' }. Adds the command if it is not there. */
export function setParameters(zpl, field, code, changes) {
  const token = field.tokens.findLast((other) => other.code === code);
  const values = Object.assign(parametersOf(field.tokens, code), changes);
  const text = `^${code}${join(values)}`;
  if (token) return apply(zpl, [{ ...token, text }]);
  return insertInField(zpl, field, text);
}

// What the field prints, or its barcode. Other commands are added before it.
const mainToken = (field) => barcodeOf(field) ?? field.tokens.find(({ code }) => CONTENT.test(code));

/** A length for a command of a field, in the unit of ^MU that counts there. */
export const lengthFor = (field, code, dots) =>
  inUnit(dots, (field.tokens.findLast((token) => token.code === code) ?? mainToken(field)).unit);

function insertInField(zpl, field, text) {
  const { start } = mainToken(field);
  return apply(zpl, [{ start, end: start, text }]);
}

export function removeCommand(zpl, field, code) {
  return apply(
    zpl,
    field.tokens.filter((token) => token.code === code).map((token) => ({ ...token, text: '' }))
  );
}

export const addCommand = insertInField;

/** Replace a command of a field by other ZPL. */
export const replaceCommand = (zpl, token, text) => apply(zpl, [{ ...token, text }]);

/** Move fields. moves: [{ field, dx, dy }] in dots. Those that move equally far keep their distances at the edge. */
export function moveFields(zpl, moves) {
  // How far they can go before the first one would leave the label
  const limits = { x: new Map(), y: new Map() };
  for (const { field, dx, dy } of moves) {
    limits.x.set(dx, Math.max(limits.x.get(dx) ?? dx, -Math.max(field.x, 0)));
    limits.y.set(dy, Math.max(limits.y.get(dy) ?? dy, -Math.max(field.y, 0)));
  }
  return apply(
    zpl,
    moves.map(({ field, dx, dy }) => {
      const token = field.tokens.findLast(({ code }) => /^F[OT]$/.test(code));
      const [, , ...rest] = token ? parametersOf([token], token.code) : [];
      const { unit } = token ?? field.tokens[0];
      const [x, y] = [field.x + limits.x.get(dx), field.y + limits.y.get(dy)].map((value) =>
        inUnit(Math.max(value, 0), unit)
      );
      const text = `${token?.name ?? '^FO'}${[x, y, ...rest].join(',')}`;
      return token ? { ...token, text } : { start: field.start, end: field.start, text };
    })
  );
}

/**
 * Change the module width of a barcode, the height of its bars, or both. The barcodes after it that rely on the
 * old width keep it.
 */
export function setBarcodeSize(zpl, fields, field, { width, height }) {
  const edits = [];
  const barcode = barcodeOf(field);
  if (height !== undefined) {
    const values = Object.assign(parametersOf([barcode], barcode.code), {
      [BARCODES[barcode.code].height]: inUnit(height, barcode.unit),
    });
    edits.push({ ...barcode, text: `^${barcode.code}${join(values)}` });
  }
  if (width !== undefined) {
    const own = field.tokens.findLast(({ code }) => code === 'BY');
    const [, ...rest] = parametersOf(field.tokens, 'BY'); // without them, those before still count
    const text = `^BY${join([lengthFor(field, own ? 'BY' : barcode.code, width), ...rest])}`;
    edits.push(own ? { ...own, text } : { start: barcode.start, end: barcode.start, text });
    const next = fields.slice(field.index + 1).find((other) => other.kind === 'barcode');
    if (!own && next && !hasOwnWidth(next, field)) {
      const { start, unit } = barcodeOf(next);
      edits.push({ start, end: start, text: `^BY${inUnit(field.settingsBefore.BY[0], unit)}` });
    }
  }
  return apply(zpl, edits);
}

// Whether ^BY comes after another field
const hasOwnWidth = (field, other) =>
  [...field.before, ...field.tokens].some(({ code, start }) => code === 'BY' && start >= other.end);

/** Remove fields, but not the settings in them that fields after them rely on. */
export function removeFields(zpl, fields, chosen) {
  return apply(
    zpl,
    chosen.map(({ start, end, tokens, index }) => {
      const isUsed = fields.some((other) => other.index > index && !chosen.includes(other));
      const kept = isUsed ? tokens.filter(({ code }) => SETUP.test(code)) : [];
      const isBarcodeUsed = fields.some(
        (other) =>
          other.kind === 'barcode' &&
          other.index > index &&
          !chosen.includes(other) &&
          !hasOwnWidth(other, fields[index])
      );
      const text = kept
        .filter(({ code }) => code !== 'BY' || isBarcodeUsed)
        .map((token) => token.text)
        .join('');
      // With its line break, unless something else is on the line
      const [space] = /^[ \t]*\r?\n/.exec(zpl.slice(end)) ?? [''];
      const startsLine = start === 0 || zpl[start - 1] === '\n';
      return { start, end: end + (startsLine && !text ? space.length : 0), text };
    })
  );
}

// The settings that change how a field looks
function neededBy({ kind, tokens }) {
  const hasOwnFont = tokens.some(({ code, parameters }) => /^A@?$/.test(code) && /,\s*[\d.]/.test(parameters));
  return [
    ...['FW', 'LH', 'LR', 'MU'],
    ...(['text', 'other'].includes(kind) && !hasOwnFont ? ['CF'] : []),
    ...(['barcode', 'other'].includes(kind) ? ['BY'] : []),
  ];
}

// A field can end without ^FS, and settings after it would then count for it
const endOf = (field) => (field && field.tokens.at(-1).code !== 'FS' ? '^FS' : '');
const withEnd = (text) => `${text}${/\^FS\s*$/i.test(text) ? '' : '^FS'}`;

// Put ZPL of fields where settings count, each with those that it needs: [{ text, settings, codes }]
function place(settings, parts) {
  let now = settings;
  const texts = parts.map((part) => {
    const text = transition(now, part.settings, part.codes) + part.text;
    now = followAll(now, tokenize(text));
    return text;
  });
  return { texts, settings: now };
}

function addAtEnd(zpl, label, parts) {
  const { texts, settings } = place(label.settings, parts);
  texts[texts.length - 1] += transition(settings, label.settings); // for what is added next
  const before = zpl.slice(0, label.insertAt);
  const text = `${endOf(label.fields.at(-1))}${/\n\s*$/.test(before) ? '' : '\n'}${texts.join('\n')}\n`;
  return apply(zpl, [{ start: label.insertAt, end: label.insertAt, text }]);
}

/** Add a new field at the end of a label. x and y are its place on the label, and all lengths are in dots. */
export function addField(zpl, label, commands, { x, y }) {
  const [left, top] = [x, y].map((value, i) => Math.max(value - label.settings.LH[i], 0));
  const text = `^FO${left},${top}${commands}`;
  return addAtEnd(zpl, label, [{ text, settings: { ...label.settings, MU: ['D'] }, codes: ['MU'] }]);
}

/** The ZPL of a field with the settings that it needs, when nothing is set before it. */
export function copyField(field) {
  const { settingsBefore: settings, tokens } = field;
  const text = withEnd(tokens.map((token) => token.text).join(''));
  return transition(defaultSettings(settings.density), settings, neededBy(field)) + text;
}

/** Add copies of fields at the end of a label, moved by dx and dy dots. */
export function pasteFields(zpl, label, copies, { dx, dy }) {
  const fieldIn = (text) => parse(text, { density: label.settings.density })[0].fields[0];
  const parts = copies.map((copy) => {
    const text = `^XA${copy}^XZ`;
    const moved = moveFields(text, [{ field: fieldIn(text), dx, dy }]);
    const field = fieldIn(moved);
    return { text: moved.slice(field.start, field.end), settings: field.settingsBefore, codes: neededBy(field) };
  });
  return addAtEnd(zpl, label, parts);
}

/** Swap a field with the one before (-1) or after it (1), which prints it below or above that one. */
export function reorderField(zpl, label, field, step) {
  const other = label.fields[field.index + step];
  if (!other) return zpl;
  const [first, second] = step > 0 ? [field, other] : [other, field];
  const partOf = (of) => ({
    text: withEnd(zpl.slice(of.start, of.end)),
    settings: of.settingsBefore,
    codes: neededBy(of),
  });
  const between = label.tokens.filter(({ start }) => start >= first.end && start < second.start);
  // Each at the place of the other one, while what is between them stays
  const start = place(first.settingsBefore, [partOf(second)]);
  const end = place(followAll(start.settings, between), [partOf(first)]);
  return apply(zpl, [
    { ...first, text: endOf(label.fields[first.index - 1]) + start.texts[0] },
    { ...second, text: end.texts[0] + transition(end.settings, second.settings) },
  ]);
}

/** Change a setting of the label, such as ^PW, and leave its other parameters. A size is in dots. */
export function setLabelCommand(zpl, label, code, value) {
  const token = label.tokens.findLast((other) => other.code === code);
  if (token) {
    const [, ...rest] = parametersOf([token], code);
    const text = [`^${code}${LENGTHS.test(code) ? inUnit(value, token.unit) : value}`, ...rest].join(',');
    return apply(zpl, [{ ...token, text }]);
  }
  const at = label.start + 3; // after ^XA
  return apply(zpl, [{ start: at, end: at, text: `\n^${code}${value}` }]);
}

/** How often a label is printed. ^PQ goes away when it says nothing else. */
export function setCopies(zpl, label, count) {
  const token = label.tokens.findLast(({ code }) => code === 'PQ');
  if (count > 1 || (token && parametersOf([token], 'PQ').slice(1).some(Boolean)))
    return setLabelCommand(zpl, label, 'PQ', count);
  return token ? replaceCommand(zpl, token, '') : zpl;
}

/** The text of a field as a person writes it: without the codes of ^FH, ^FB and QR codes. */
export function readContent(field, delimiters = DELIMITERS) {
  const text = dataOf(field, delimiters);
  if (barcodeOf(field)?.code === 'BQ') return text.replace(QR_PREFIX, '');
  return isBlock(field.tokens) ? text.replaceAll('\\&', '\n') : text;
}

// What a QR code needs before its data. A mode for digits or capital letters stays as long as the data has nothing else.
function qrPrefix(old, content) {
  const [prefix, level, mode] = QR_PREFIX.exec(old) ?? ['QA,', 'Q', 'A,'];
  const fits = { 'M,N': /^\d+$/, 'M,A': /^[\dA-Z $%*+\-./:]+$/ }[mode.toUpperCase()];
  return mode.length === 2 || fits?.test(content) ? prefix : `${level}A,`;
}

/**
 * Change the text of a field. Characters that would start a command are written with ^FH. data is the command to
 * replace, which can also be ^FN.
 */
export function writeContent(zpl, field, content, { data = dataToken(field), delimiters = DELIMITERS } = {}) {
  const isQr = barcodeOf(field)?.code === 'BQ';
  const hex = field.tokens.findLast(({ code }) => code === 'FH');
  const written = writeData(content, { hex, code: data?.code, isBlock: isBlock(field.tokens), delimiters });
  if (data?.code === 'SN') {
    const text = [written.data, ...parametersOf([data], 'SN').slice(1)].join(',');
    return replaceCommand(zpl, data, `${written.command}^SN${text}`);
  }
  const text = `${isQr ? qrPrefix(dataOf(field), content) : ''}${written.data}`;
  if (!data) return insertInField(zpl, field, `${written.command}^FD${text}`);
  return replaceCommand(zpl, data, `${written.command}${data.code === 'FN' ? '^FD' : data.name}${text}`);
}
const dataToken = (field) => field.tokens.findLast(({ code }) => DATA.test(code));

/** Change the error correction of a QR code: H, Q, M or L. */
export function setCorrection(zpl, field, level) {
  const data = dataToken(field);
  if (!data) return zpl;
  const [prefix, , mode] = QR_PREFIX.exec(data.parameters) ?? ['', '', 'A,'];
  return replaceCommand(zpl, data, `${data.name}${level}${mode}${data.parameters.slice(prefix.length)}`);
}

/**
 * Put a text into a box, with its ^FB, or take it out with null. Outside of one, a new line is written as a space and a
 * line break. Printers leave out the line break, and the next box starts a new line there again.
 */
export function setBlock(zpl, field, command) {
  const hex = field.tokens.findLast(({ code }) => code === 'FH');
  const [from, to] = command ? [/ \n/g, '\\&'] : [newLines(hex), ' \n'];
  const data = dataToken(field);
  const edits = data ? [{ ...data, text: data.text.replace(from, to) }] : [];
  const { start } = mainToken(field);
  if (command) edits.push({ start, end: start, text: command });
  else for (const token of field.tokens.filter(({ code }) => code === 'FB')) edits.push({ ...token, text: '' });
  return apply(zpl, edits);
}

const slotCommand = (number, prompt) => `^FN${number}${prompt && `"${prompt.replace(/["^~\r\n]/g, '')}"`}`;

/** Let a field be filled in when a stored format is printed, by its number. Its own text goes away. */
export function toSlot(zpl, field, number, prompt = '') {
  const text = slotCommand(number, prompt);
  const data = field.tokens.findLast(({ code }) => DATA.test(code));
  if (!data) return insertInField(zpl, field, text);
  // ^FH would also count for what is filled in
  const hex = field.tokens.filter(({ code }) => code === 'FH').map((token) => ({ ...token, text: '' }));
  return apply(zpl, [...hex, { ...data, text }]);
}

/** Give such a field a text of its own again. */
export const fromSlot = (zpl, field, content, delimiters) =>
  writeContent(zpl, field, content, { data: slotToken(field), delimiters });

/** Change the number of ^FN, or what it asks for. */
export function setSlot(zpl, field, changes) {
  const { number, prompt } = { ...field.slot, ...changes };
  return replaceCommand(zpl, slotToken(field), slotCommand(number, prompt));
}

/** Store a label on the printer instead of printing it, or print it when path is null. */
export function setFormat(zpl, label, path) {
  const token = label.tokens.findLast(({ code }) => code === 'DF');
  if (token && path) return replaceCommand(zpl, token, `^DF${path}`);
  if (token) {
    const [rest] = /^\s*(?:\^FS)?\n?/i.exec(zpl.slice(token.end));
    return apply(zpl, [{ start: token.start, end: token.end + rest.length, text: '' }]);
  }
  const at = label.start + 3; // after ^XA
  return path ? apply(zpl, [{ start: at, end: at, text: `\n^DF${path}^FS` }]) : zpl;
}

/** Make another kind of barcode of a field. Its data is replaced if the new one cannot be expected to hold it. */
export function changeBarcode(zpl, field, code, { delimiters = DELIMITERS } = {}) {
  const token = barcodeOf(field);
  const old = BARCODES[token.code] ?? {};
  const next = BARCODES[code];
  if (!next) return zpl;
  const values = parametersOf([token], token.code);
  const parameters = next.command ? next.command.slice(3).split(',') : [];
  parameters[0] = (isTurnable(token.code) && isTurnable(code) && values[0]?.[0]) || 'N';
  if (!next.command) {
    parameters[next.height] = (old.text && values[old.height]) || inUnit(100, token.unit);
    parameters[next.text] = (old.text && values[old.text]) || 'Y';
    parameters[next.above] = (old.text && values[old.above]) || 'N';
  } else if (next.inUnits) parameters[next.inUnits] = inUnit(parameters[next.inUnits], token.unit);
  const data = field.tokens.findLast(({ code: other }) => other === 'FD' || other === 'FV');
  const edits = [{ ...token, text: `^${code}${join(parameters)}` }];
  if (data) {
    const content = token.code === 'BQ' ? data.parameters.replace(QR_PREFIX, '') : data.parameters;
    const isKept =
      variablesOf(content, delimiters).length > 0 ||
      (code === 'B3' ? /^[\dA-Z\-. $/+%]*$/ : NUMERIC.test(code) ? /^$/ : /./).test(content);
    edits.push({ ...data, text: `^FD${code === 'BQ' ? 'QA,' : ''}${isKept ? content : next.sample}` });
  }
  return apply(zpl, edits);
}
