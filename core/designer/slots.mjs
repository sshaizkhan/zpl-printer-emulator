/**
 * Stored formats: labels that a printer keeps (^DF), with fields that are filled in when it prints them (^FN).
 * Their values are kept with those of the variables, by a name such as ^FN1 that no variable can have.
 */
import { BARCODES } from './barcodes.mjs';
import { DEFAULT_HEX, QR_PREFIX, writeData } from './data.mjs';
import {
  barcodeOf,
  correctionOf,
  DELIMITERS,
  escapeValue,
  fillInWithOffsets,
  lineBreakOf,
  parametersOf,
  parse,
  replaceWithOffsets,
  tokenize,
} from './parse.mjs';

export const slotName = (number) => `^FN${number}`;
/** The field that is filled in later, or null: { number, prompt, source }. */
export const openSlot = ({ slot }) => (slot?.isOpen ? slot : null);
export const describeSlot = ({ number, prompt }) => prompt || `Field ${number}`;

// The data of a field for a value, which is printed as it is. hex is the ^FH that counts there, if any.
const dataFor = (field, value, hex) => writtenData(field, escapeValue(field.tokens, value), hex);

// The same for data that can have codes, as in the ZPL
function writtenData(field, value, hex = field.tokens.findLast(({ code }) => code === 'FH')) {
  const { command, data } = writeData(value, { hex, lineBreak: lineBreakOf(field.tokens) });
  const needsPrefix = barcodeOf(field)?.code === 'BQ' && !QR_PREFIX.test(value);
  return `${command}^FD${needsPrefix ? `${correctionOf(field)}A,` : ''}${data}`;
}

/** The fields to fill in, one for each number: [{ name, label, number, prompt }]. */
export function slotsOf(labels) {
  const found = new Map();
  for (const slot of labels.flatMap(({ fields }) => fields.map(openSlot))) {
    const known = slot && found.get(slot.number);
    if (!slot || slot.source !== null || (known && (known.prompt || !slot.prompt))) continue;
    const name = slotName(slot.number);
    found.set(slot.number, { ...slot, name, label: slot.prompt ? `${slot.prompt} (${name})` : name });
  }
  return [...found.values()].sort((a, b) => a.number - b.number);
}

export function nextSlot(fields) {
  const used = new Set(fields.map(({ slot }) => slot?.number));
  let number = 1;
  while (used.has(number)) number++;
  return number;
}

// What a field that is filled in later shows: its value, or its name without one
function shownData(field, values) {
  const { slot } = field;
  const barcode = barcodeOf(field);
  const sample = barcode ? (BARCODES[barcode.code]?.sample ?? '12345678') : describeSlot(slot);
  if (slot.source !== null) return writtenData(field, slot.source);
  return dataFor(field, values[slotName(slot.number)] ?? sample);
}

/** The ^FN of a field. */
export const slotToken = (field) => field.tokens.findLast(({ code }) => code === 'FN');

/** What to draw for a field: its ZPL with the values. */
export function previewOf(field, values, delimiters) {
  const { text } = fillInWithOffsets(field.zpl, values, delimiters);
  return openSlot(field) ? text.replace(slotToken(field).text, () => shownData(field, values)) : text;
}

// A label that a printer stores becomes one that it prints. With its ^FS, because the size of a label must come before
// the first one.
function withoutFormat(label) {
  const store = label.tokens.findIndex(({ code }) => code === 'DF');
  if (store < 0) return [];
  const [{ start, end }, next] = label.tokens.slice(store);
  return [{ start, end: next?.code === 'FS' ? next.end : end, text: '' }];
}

/** The ZPL that prints one of the labels, with the same values as the fields that are drawn. */
export function previewOfLabel(zpl, labelNumber, values, delimiters) {
  const { text } = fillInWithOffsets(zpl, values, delimiters);
  const labels = parse(text);
  const label = labels[labelNumber];
  const slots = label.fields.filter(openSlot).map((field) => ({ ...slotToken(field), text: shownData(field, values) }));
  const edits = [...withoutFormat(label), ...slots].map(({ start, end, text: part }) => ({
    start: start - label.start,
    end: end - label.start,
    text: part,
  }));
  const { text: own } = replaceWithOffsets(text.slice(label.start, label.end), edits);
  // What it needs of the ZPL before it: files, and the settings of other labels
  const files = tokenize(text).filter(({ code, end }) => end <= label.start && /^D[GUY]$/.test(code));
  return [
    ...files.map((token) => `${token.text}\n`),
    ...label.recalled.map((format) => `${text.slice(format.start, format.end)}\n`),
    '^XA',
    ...label.before.map((token) => token.text),
    own.slice(3),
  ].join('');
}

/** The commands that move, turn, mirror or double the whole label, such as ^POI. Fields are drawn without them. */
export const shiftsOf = ({ before, recalled, tokens }) =>
  ['LT', 'LS', 'JM', 'PO', 'PM']
    .map((code) =>
      [...before, ...recalled.flatMap((format) => format.tokens), ...tokens].findLast((token) => token.code === code)
    )
    .filter((token) => /^(?:L[TS]\s*[+-]?0*[1-9]|JM\s*B|PO\s*I|PM\s*Y)/i.test(token?.text.slice(1) ?? ''))
    .map((token) => token.text.trim());

/** A path such as SHIP or E:SHIP.ZPL with its drive and extension, or null if it cannot be one. */
export function toFormatPath(text) {
  const [, drive = 'R', name] = /^\s*(?:([A-Z]):)?([\w-]{1,16})(?:\.ZPL)?\s*$/i.exec(text) ?? [];
  return name ? `${drive}:${name}.ZPL`.toUpperCase() : null;
}

const pathOf = (label, code) => {
  const [path] = parametersOf(label.tokens, code);
  return path === undefined ? null : (toFormatPath(path) ?? path);
};
/** Where the printer stores a label, or null for one that it prints. */
export const formatOf = (label) => pathOf(label, 'DF');

/** The formats that no label in the same ZPL prints. */
export const waitingFormats = (labels) =>
  labels.filter((label) => {
    const path = formatOf(label);
    return path && !labels.some((other) => pathOf(other, 'XF') === path);
  });

/** The ZPL that prints a stored format. fallback(slot) is the value of a field without one, or null to leave it out. */
export function recall(label, values, fallback = () => null) {
  const lines = [`^XA${label.tokens.some(({ text }) => /^\^CI28\b/.test(text)) ? '^CI28' : ''}`];
  lines.push(`^XF${formatOf(label)}^FS`);
  for (const slot of slotsOf([label])) {
    const value = values[slot.name] ?? fallback(slot);
    if (value === null) continue;
    const users = label.fields.filter((field) => openSlot(field)?.number === slot.number);
    // All of them get the same data. A barcode with other data is worse than a text with a code in it
    const byCode = (code) => users.find((user) => barcodeOf(user)?.code === code);
    const field = byCode('BQ') ?? byCode('BC') ?? users[0];
    // The ^FH of the format would count, unless there is one here
    const hasHex = users.some(({ tokens }) => tokens.some(({ code }) => code === 'FH'));
    const data = hasHex ? `^FH${dataFor(field, value, DEFAULT_HEX)}` : dataFor(field, value);
    lines.push(`${slot.name}${data}^FS`);
  }
  return [...lines, '^XZ'].join('\n');
}

/**
 * What to send to print a design once for each of the values. The printer stores its formats, and prints them.
 * A format that stays the same is only sent once.
 */
export function printable(zpl, list, delimiters = DELIMITERS) {
  const parts = [];
  let last = null;
  for (const values of list) {
    const { text } = fillInWithOffsets(zpl, values, delimiters);
    const labels = parse(text);
    const formats = waitingFormats(labels);
    if (text !== last || formats.length < labels.length) parts.push(text);
    last = text;
    parts.push(...formats.map((label) => recall(label, values)));
  }
  return parts.join('\n');
}

/**
 * The design as a label with its values, to find mistakes where they are: { text, toOriginal }. Formats become
 * labels, because what does not fit is only known with the values.
 */
export function checkable(zpl, values, delimiters = DELIMITERS) {
  const filled = fillInWithOffsets(zpl, values, delimiters);
  const edits = waitingFormats(parse(filled.text)).flatMap((label) => {
    const slots = label.fields.filter((field) => openSlot(field)?.source === null && slotValue(field, values) !== null);
    if (!slots.length) return [];
    return [
      ...withoutFormat(label),
      ...slots.map((field) => ({ ...slotToken(field), text: dataFor(field, slotValue(field, values)) })),
    ];
  });
  const { text, toOriginal } = replaceWithOffsets(filled.text, edits);
  return { text, toOriginal: (offset) => filled.toOriginal(toOriginal(offset)) };
}
const slotValue = (field, values) => values[slotName(field.slot.number)] ?? null;
