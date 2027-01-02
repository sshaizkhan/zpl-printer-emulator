/** Changes to the ZPL of a design. All return the new ZPL, and leave the rest of it as it was. */
import { CONTENT } from '../tokens.js';
import { BARCODES, isTurnable } from './barcodes.mjs';
import { changeAround, joinLines, QR_PREFIX, readData, rewriteData, writeData } from './data.mjs';
import {
  barcodeOf,
  charactersOf,
  correctionOf,
  dataOf,
  DELIMITERS,
  encodingOf,
  escapeValue,
  isForLabel,
  lacksPlace,
  lineBreakOf,
  parametersOf,
  parse,
  replaceWithOffsets,
  tokenize,
  unescapeValue,
  variablesOf,
} from './parse.mjs';
import { afterLabel, defaultSettings, follow, followAll, hasLengths, inUnit, isSame, transition } from './settings.mjs';
import { slotToken } from './slots.mjs';

const DATA = /^(?:F[DV]|SN)$/;
const BARCODE = /^B[^Y]$/;
const LENGTHS = /^(?:PW|LL)$/;

// The commands in changed ZPL of a field, with what the formats that it recalls set
const tokensIn = (text, field) =>
  tokenize(text).map((token) => {
    const recall = token.code === 'XF' && field.tokens.find((other) => other.sets && other.text === token.text);
    return recall ? { ...token, sets: recall.sets } : token;
  });

const apply = (zpl, edits) => replaceWithOffsets(zpl, edits).text;

// The ZPL of a field with such edits
const applyInside = (zpl, { start, end }, edits) =>
  apply(
    zpl.slice(start, end),
    edits.map((edit) => ({ ...edit, start: edit.start - start, end: edit.end - start }))
  );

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

/**
 * Move fields. moves: [{ field, dx, dy }] in dots. Those that move equally far keep their distances at the edge. A
 * coordinate with a variable gets its number later, so only one that a person has typed (isTyped) replaces it.
 */
export function moveFields(zpl, all) {
  const moves = all.filter(({ field }) => !field.isFixed);
  // How far they can go before the first one would leave the label
  const limits = { x: new Map(), y: new Map() };
  for (const { field, dx, dy } of moves) {
    limits.x.set(dx, Math.max(limits.x.get(dx) ?? dx, -Math.max(field.x, 0)));
    limits.y.set(dy, Math.max(limits.y.get(dy) ?? dy, -Math.max(field.y, 0)));
  }
  return apply(
    zpl,
    moves.map(({ field, dx, dy, isTyped }) => {
      const token = field.tokens.findLast(({ code }) => /^F[OT]$/.test(code));
      const [oldX, oldY, ...rest] = token ? parametersOf([token], token.code) : [];
      const { unit } = token ?? field.tokens[0];
      const [x, y] = [
        [oldX, dx, field.x + limits.x.get(dx)],
        [oldY, dy, field.y + limits.y.get(dy)],
      ].map(([old, by, dots]) => {
        const stays = old && (Number.isNaN(parseFloat(old)) ? !isTyped || !by : !by);
        return stays ? old : inUnit(Math.max(dots, 0), unit);
      });
      const text = `${token?.name ?? '^FO'}${[x, y, ...rest].join(',')}`;
      return token ? { ...token, text } : { start: field.start, end: field.start, text };
    })
  );
}

/**
 * Replace the ZPL of some fields of a label, so that all others stay as they are, also on other labels: a setting that
 * they rely on is put back after the changed field. changes: [{ field, text }], in their order.
 */
function replaceFields(zpl, changes) {
  if (!changes.length) return zpl;
  const labels = parse(zpl, { density: changes[0].field.settings.density });
  let now = changes[0].field.settingsBefore;
  const edits = changes.map(({ field, text }, i) => {
    const { start, end } = field;
    const after = followAll(now, tokensIn(text, field));
    const relied = findRelied(labels, after, end, changes[i + 1]?.field.start);
    now = relied.settings;
    const restored = transition(after, field.settings, relied.codes);
    const isLeft = tokenize(text).some(({ code }) => CONTENT.test(code));
    if (restored) return { start, end, text: `${isLeft ? withEnd(text) : text}${restored}` };
    // With its line break, unless something else is on the line
    const [space] = /^[ \t]*\r?\n/.exec(zpl.slice(end)) ?? [''];
    const isLine = !text && (start === 0 || zpl[start - 1] === '\n');
    return { start, end: end + (isLine ? space.length : 0), text };
  });
  return apply(zpl, edits);
}

/**
 * The settings that what stands in a part of the ZPL needs as they were, when others (now) count at its start:
 * { codes, settings }, where settings are those at its end, with these put back.
 */
function findRelied(labels, now, start, end = Infinity) {
  const codes = new Set();
  let settings = now;
  const need = (before, wanted) => {
    for (const code of wanted.filter((each) => !isSame(settings, before, each))) {
      codes.add(code);
      settings = { ...settings, [code]: before[code] };
    }
  };
  for (const label of labels.filter((each) => each.end > start && each.start < end)) {
    const atStart = settings;
    const fields = new Map(label.fields.map((field) => [field.start, field]));
    for (const token of label.tokens.filter((each) => each.start >= start && each.start < end)) {
      const field = fields.get(token.start);
      // A barcode can have a ^BY of its own before its command
      if (field)
        need(
          token.settings,
          neededBy(field).filter((code) => code !== 'BY' || field.kind === 'other')
        );
      if (hasLengths(token)) need(token.settings, ['MU']);
      if (BARCODE.test(token.code)) need(token.settings, ['BY']);
      settings = follow(settings, token);
    }
    if (label.end > end) break;
    if (label.fields.length) need(label.settings, FOR_LABEL);
    if (label.isStored && label.start < start) break; // it counts for no other label
    settings = label.isStored ? atStart : afterLabel(settings);
  }
  return { codes: [...codes], settings };
}

/** Change the module width of a barcode, the height of its bars, or both. */
export function setBarcodeSize(zpl, field, { width, height }) {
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
  }
  return replaceFields(zpl, [{ field, text: applyInside(zpl, field, edits) }]);
}

/** Remove fields, but not what they have for the whole label. */
export function removeFields(zpl, fields, chosen) {
  const changes = fields
    .filter((field) => chosen.includes(field))
    .map((field) => {
      const before = fields[field.index - 1];
      const kept = field.tokens.filter(isForLabel);
      const last = kept.findLast(hasLengths);
      const units = field.tokens.filter(({ code, start }) => code === 'MU' && start < last?.start);
      const texts = field.tokens.filter((token) => kept.includes(token) || units.includes(token));
      // The field before it can end without ^FS
      return { field, text: [chosen.includes(before) ? '' : endOf(before), ...texts.map(({ text }) => text)].join('') };
    });
  return replaceFields(zpl, changes);
}

const FOR_LABEL = ['PO', 'PM', 'LS', 'LT', 'JM', 'PW', 'LL']; // the settings of the whole label

// The letter of the font that a field uses, as in the settings for ^CW, or null
function fontOf(field) {
  const { kind, tokens } = field;
  if (kind === 'symbol' || barcodeOf(field) || !printsData(field)) return null;
  const own = tokens.findLast(({ code }) => code === 'A' || code === 'A@');
  const letter = own?.code === 'A@' ? '' : own?.parameters.trim()[0] || field.settings.CF[0];
  return letter && `CW${letter.toUpperCase()}`;
}
const printsData = ({ tokens }) => tokens.some(({ code }) => /^(?:F[DVN]|SN)$/.test(code)); // a graphic can have some too

// The settings that change how a field looks. Any can count for a stored format that it recalls
function neededBy(field) {
  const { kind, tokens, settings } = field;
  if (kind === 'other') return Object.keys(settings).filter((code) => code !== 'density' && !FOR_LABEL.includes(code));
  const hasSize = ({ code, parameters }) =>
    code === 'GS' ? /,\s*[\d.]+\s*,\s*[\d.]/.test(parameters) : /^A@?$/.test(code) && /,\s*[\d.]/.test(parameters);
  return [
    ...['FW', 'LH', 'LR', 'MU'],
    ...(printsData(field) ? ['CI', 'PA'] : []),
    ...(barcodeOf(field) ? ['BY'] : []),
    ...(printsData(field) && (kind === 'symbol' || !barcodeOf(field)) && !tokens.some(hasSize) ? ['CF'] : []),
    ...[fontOf(field)].filter(Boolean),
  ];
}

// A field can end without ^FS, and settings after it would then count for it
const endOf = (field) => (field && field.tokens.at(-1).code !== 'FS' ? '^FS' : '');
const withEnd = (text) => `${text}${/\^FS\s*$/i.test(text) ? '' : '^FS'}`;

// Put ZPL of fields where settings count, each with those that it needs: [{ field, text, settings, codes }]
function place(settings, parts) {
  let now = settings;
  const texts = parts.map((part) => {
    const text = transition(now, part.settings, part.codes) + part.text;
    now = followAll(now, tokensIn(text, part.field));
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
  const justified = label.settings.FW[1] === '0' ? '' : ',0'; // else it would end where it is put
  const text = `^FO${left},${top}${justified}${commands}`;
  return addAtEnd(zpl, label, [{ field: label, text, settings: afterLabel(label.settings), codes: ['MU'] }]);
}

/**
 * What changes in a field so that it needs no letter of ^CW: its new texts by token. With another font for its letter in
 * the settings where it goes, it has the file of its font by ^A@.
 */
function withOwnFont(field, target) {
  const letters = field.kind === 'other' ? [] : field.tokens.filter((token) => token.code === 'CW');
  const changed = new Map(letters.map((token) => [token, '']));
  const code = fontOf(field);
  const own = field.tokens.findLast((token) => token.code === 'A');
  const { settings } = own ?? field; // a ^CW after ^A is too late for it
  if (!code || isSame(settings, target, code)) return changed;
  const [path] = settings[code] ?? [`Z:${code.slice(2)}.FNT`]; // that of the printer
  if (!own) return changed.set(mainToken(field), `^A@,,,${path}${mainToken(field).text}`);
  const [font, height = '', width = ''] = parametersOf([own], 'A');
  return changed.set(own, `^A@${[font.slice(1), height, width, path]}`);
}
const neededElsewhere = (field) => neededBy(field).filter((code) => !/^CW/.test(code));

/** The ZPL of a field with the settings that it needs, when nothing is set before it. */
export function copyField(field) {
  const { settingsBefore: settings, tokens } = field;
  const nothing = defaultSettings(settings.density);
  const changed = withOwnFont(field, nothing);
  const texts = tokens.filter((token) => !isForLabel(token)).map((token) => changed.get(token) ?? token.text);
  return transition(nothing, settings, neededElsewhere(field)) + withEnd(texts.join(''));
}

// A field of some ZPL that place() puts where these settings count
function partOf(zpl, field, target) {
  const edits = Array.from(withOwnFont(field, target), ([token, text]) => ({ ...token, text }));
  const text = withEnd(applyInside(zpl, field, edits));
  return { field, text, settings: field.settingsBefore, codes: neededElsewhere(field) };
}

/** Add copies of fields at the end of a label, moved by dx and dy dots. */
export function pasteFields(zpl, label, copies, { dx, dy }) {
  const fieldIn = (text) => parse(text, { density: label.settings.density })[0].fields[0];
  const parts = copies.map((copy) => {
    const text = `^XA${copy}^XZ`;
    const moved = moveFields(text, [{ field: fieldIn(text), dx, dy }]);
    return partOf(moved, fieldIn(moved), label.settings);
  });
  return addAtEnd(zpl, label, parts);
}

/**
 * Swap a field with the one before (-1) or after it (1), which prints it below or above that one. fields are those of
 * the label with their places, see withPlaces(): a ^FT without a coordinate gets it, or it would go on after another text.
 */
export function reorderField(zpl, label, field, step, fields = label.fields) {
  const other = label.fields[field.index + step];
  if (!other) return zpl;
  const [first, second] = step > 0 ? [field, other] : [other, field];
  // A field without any position does not change where the next ^FT goes on
  const next = fields.slice(second.index + 1).find(({ tokens }) => tokens.some(({ code }) => /^F[OT]$/.test(code)));
  const open = [fields[first.index], fields[second.index], next].filter((each) => each && lacksPlace(each));
  if (open.length && fields !== label.fields) {
    const text = moveFields(
      zpl,
      open.map((each) => ({ field: each, dx: 0, dy: 0 }))
    );
    const placed = parse(text, { density: label.settings.density }).find(({ start }) => start === label.start);
    return reorderField(text, placed, placed.fields[field.index], step);
  }
  // Each at the place of the other one, while what is between them stays
  const put = (of, settings) => place(settings, [partOf(zpl, of, settings)]);
  const start = put(second, first.settingsBefore);
  const unit = transition(start.settings, first.settings, ['MU']); // of what is between them
  const between = label.tokens.filter((token) => token.start >= first.end && token.start < second.start);
  const end = put(first, followAll(start.settings, [...tokenize(unit), ...between]));
  return apply(zpl, [
    { ...first, text: endOf(label.fields[first.index - 1]) + start.texts[0] + unit },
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
  return contentOf(field, delimiters)
    .map(({ text }) => text)
    .join('');
}

/**
 * The same as a value, for a field that is filled in later: { value, hasCodes }. hasCodes tells that there are codes
 * such as FNC1, which a value cannot have: it is printed as it is.
 */
export function readValue(field, delimiters = DELIMITERS) {
  let hasCodes = false;
  const value = changeAround(readContent(field, delimiters), delimiters, (text) => {
    const part = unescapeValue(field.tokens, text);
    hasCodes ||= part.hasCodes;
    return part.value;
  });
  return { value, hasCodes };
}

// Its characters, see readData()
function contentOf(field, delimiters) {
  const characters = joinLines(charactersOf(field, delimiters), lineBreakOf(field.tokens) === '\\&');
  if (barcodeOf(field)?.code !== 'BQ') return characters;
  const [{ length }] = QR_PREFIX.exec(dataOf(field, delimiters)) ?? [''];
  return characters.slice(length);
}

// What a QR code needs before its data. A mode for digits or capital letters stays as long as the data has nothing else.
function qrPrefix(field, content) {
  const level = correctionOf(field);
  const [prefix, , mode] = QR_PREFIX.exec(dataOf(field)) ?? [`${level}A,`, level, 'A,'];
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
  const options = { hex, code: data?.code, lineBreak: lineBreakOf(field.tokens), delimiters, ...encodingOf(field) };
  const written = writeData(content, options);
  // What has not changed stays as it is written
  if (hex) written.data = rewriteData(contentOf(field, delimiters), content, options) ?? written.data;
  if (data?.code === 'SN') {
    const text = [written.data, ...parametersOf([data], 'SN').slice(1)].join(',');
    return replaceCommand(zpl, data, `${written.command}^SN${text}`);
  }
  const text = `${isQr ? qrPrefix(field, content) : ''}${written.data}`;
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

const readField = (field, data) =>
  readData(data, {
    hex: field.tokens.findLast(({ code }) => code === 'FH'),
    delimiters: DELIMITERS,
    ...encodingOf(field),
  });

// Data for a ^FB, where \\ starts a code
const intoBlock = (field, data) =>
  readField(field, data)
    .map(({ text, written }) => (text === '\\' ? written + written : written))
    .join('')
    .replace(/ \n/g, '\\&');

// Data of a ^FB without its codes, see readCodes() in text-block.js
function outOfBlock(field, data) {
  const characters = readField(field, data);
  let result = '';
  for (let i = 0; i < characters.length; i++) {
    const { text, written } = characters[i];
    if (text !== '\\') result += written;
    else {
      const next = characters[++i];
      result += { '&': ' \n', '-': '' }[next?.text] ?? next?.written ?? '';
    }
  }
  return result;
}

/**
 * Put a text into a box, with its ^FB, or take it out with null. Outside of one, a new line is written as a space and a
 * line break. Printers leave out the line break, and the next box starts a new line there again.
 */
export function setBlock(zpl, field, command) {
  const data = dataToken(field);
  const change = command ? intoBlock : outOfBlock;
  const edits = data ? [{ ...data, text: data.name + change(field, data.parameters) }] : [];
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
  const edits = field.tokens.filter(({ code }) => code === 'FH').map((token) => ({ ...token, text: '' }));
  const code = barcodeOf(field);
  const level = correctionOf(field);
  // The error correction goes with the data, so ^BQ gets it
  if (code?.code === 'BQ' && level !== (parametersOf([code], 'BQ')[3] || 'Q').toUpperCase())
    edits.push({ ...code, text: `^BQ${join(Object.assign(parametersOf([code], 'BQ'), { 3: level }))}` });
  return apply(zpl, [...edits, { ...data, text }]);
}

/** Give such a field a text of its own again. */
export const fromSlot = (zpl, field, value, delimiters = DELIMITERS) =>
  writeContent(
    zpl,
    field,
    changeAround(value, delimiters, (text) => escapeValue(field.tokens, text)),
    { data: slotToken(field), delimiters }
  );

/** Change the number of ^FN, or what it asks for. */
export function setSlot(zpl, field, changes) {
  const { number, prompt } = { ...field.slot, ...changes };
  return replaceCommand(zpl, slotToken(field), slotCommand(number, prompt));
}

/**
 * The edits that put back what the labels after this one rely on, when other settings (now) count after it. A stored format
 * keeps its settings to itself, so the label after it needs them too.
 */
function restoreAfter(labels, label, now) {
  const later = labels.filter(({ start }) => start > label.start);
  const last = later.findIndex(({ isStored }) => !isStored);
  return later.slice(0, last < 0 ? later.length : last + 1).map((next) => {
    const { codes } = findRelied(next.isStored ? [next] : labels, now, next.start);
    const start = next.start + 3; // after ^XA
    return { start, end: start, text: transition(now, next.settingsBefore, codes) };
  });
}

/**
 * Store a label on the printer instead of printing it, or print it when path is null. What it sets does not count for the
 * labels after it while it is stored, so the next one gets what it relies on.
 */
export function setFormat(zpl, label, path) {
  const token = label.tokens.findLast(({ code }) => code === 'DF');
  if (token && path) return replaceCommand(zpl, token, `^DF${path}`);
  if (!token && !path) return zpl;
  const at = label.start + 3; // after ^XA
  const [rest] = token ? /^\s*(?:\^FS)?\n?/i.exec(zpl.slice(token.end)) : [];
  const edits = token
    ? [{ start: token.start, end: token.end + rest.length, text: '' }]
    : [{ start: at, end: at, text: `\n^DF${path}^FS` }];
  const labels = parse(zpl, { density: label.settings.density });
  const now = token ? afterLabel(label.settings) : label.settingsBefore;
  return apply(zpl, [...edits, ...restoreAfter(labels, label, now)]);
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
    const isKept = variablesOf(content, delimiters).length > 0 || (next.holds?.(content) ?? content !== '');
    edits.push({ ...data, text: `^FD${code === 'BQ' ? 'QA,' : ''}${isKept ? content : next.sample}` });
  }
  return apply(zpl, edits);
}
