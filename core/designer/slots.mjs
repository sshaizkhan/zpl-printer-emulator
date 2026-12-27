/**
 * Stored formats: labels that a printer keeps (^DF), with fields that are filled in when it prints them (^FN).
 * Their values are kept with those of the variables, by a name such as ^FN1 that no variable can have.
 */
import { BARCODES } from './barcodes.mjs';
import { barcodeOf, DELIMITERS, fillInWithOffsets, parametersOf, parse, replaceWithOffsets } from './parse.mjs';

const clean = (value) => value.replace(/[\^~\r\n]/g, ' ');
const QR_PREFIX = /^[HQML]?[AM],/i; // the error correction and how to read the data, without which nothing is printed

export const slotName = (number) => `^FN${number}`;
/** The field that is filled in later, or null: { number, prompt, source }. */
export const openSlot = ({ slot }) => (slot?.isOpen ? slot : null);
export const describeSlot = ({ number, prompt }) => prompt || `Field ${number}`;

const dataFor = (field, value) =>
  `^FD${barcodeOf(field)?.code === 'BQ' && !QR_PREFIX.test(value) ? 'QA,' : ''}${clean(value)}`;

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

/** What to draw for a field: its ZPL with the values. A field that is filled in later shows its name without one. */
export function previewOf(field, values, delimiters) {
  const { text } = fillInWithOffsets(field.zpl, values, delimiters);
  const slot = openSlot(field);
  if (!slot) return text;
  const barcode = barcodeOf(field);
  const sample = barcode ? (BARCODES[barcode.code]?.sample ?? '12345678') : describeSlot(slot);
  const value = slot.source ?? values[slotName(slot.number)] ?? sample;
  const token = field.tokens.findLast(({ code }) => code === 'FN');
  return text.replace(token.text, () => dataFor(field, value));
}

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

// The formats that no label in the same ZPL prints
const waitingFormats = (labels) =>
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
    lines.push(`${slot.name}${dataFor(users.find((field) => barcodeOf(field)?.code === 'BQ') ?? users[0], value)}^FS`);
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
    // With its ^FS, because the size of a label must come before the first one
    const [, end] = label.tokens.filter(({ code }, i) => code === 'DF' || label.tokens[i - 1]?.code === 'DF');
    const store = label.tokens.find(({ code }) => code === 'DF');
    return [
      { start: store.start, end: end?.code === 'FS' ? end.end : store.end, text: '' },
      ...slots.map((field) => {
        const token = field.tokens.findLast(({ code }) => code === 'FN');
        return { ...token, text: dataFor(field, slotValue(field, values)) };
      }),
    ];
  });
  const { text, toOriginal } = replaceWithOffsets(filled.text, edits);
  return { text, toOriginal: (offset) => filled.toOriginal(toOriginal(offset)) };
}
const slotValue = (field, values) => values[slotName(field.slot.number)] ?? null;
