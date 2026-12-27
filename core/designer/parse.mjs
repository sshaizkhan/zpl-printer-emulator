/**
 * Reads the labels in ZPL for the designer. The ZPL itself is the design: a field knows where it stands in the
 * text, so that a change only touches the commands that it is about.
 */
import { BARCODES } from './barcodes.mjs';

// The tokens of core/check/tokens.js, which browsers cannot import
const TOKENS = /CT~~CD,~CC\^~CT~|\^F[DVX][^^]*|[\^~][^^~]*/gi;
const NAME = /^[\^~](A@|A|[A-Z][A-Z0-9])/i;
const CONTENT = /^(?:F[DVN]|SN|G[BCDEFS]|XG|IM|IL|XF)$/; // makes a field print something
const RECALLS = /^(?:XG|IM|IL)$/;
/** Settings that also count for the fields after them. */
export const SETUP = /^(?:BY|CF|CI|CW|FE|FW|LH|LR|MU|PA)$/;
const BETWEEN = /^(?:FX|LL|LS|LT|MC|MD|MM|MN|MT|PM|PO|PQ|PR|PW|JM|JU|JZ|SD|PH|PP|PF|PS|LF|HT|FL|SE)$/;
const BARCODE = /^B(?!Y)[A-Z0-9]$/;
const FONT = /^(?:A@|CW)$/;
/** What stands before and after the name of a variable. */
export const DELIMITERS = { open: '{{', close: '}}' };

const SHAPES = {
  GB: 'box',
  GC: 'circle',
  GE: 'ellipse',
  GD: 'diagonal',
  GF: 'image',
  XG: 'image',
  IM: 'image',
  GS: 'symbol',
};
const WITH_COLOR = { GB: 3, GC: 2, GD: 3, GE: 3 }; // the parameter that can be W for white

/** Each token is { code, name, parameters, text, start, end }, where text ends without line breaks. */
export function tokenize(zpl) {
  const tokens = [];
  TOKENS.lastIndex = 0;
  for (let match = TOKENS.exec(zpl); match; match = TOKENS.exec(zpl)) {
    let [text] = match;
    const start = match.index;
    // Binary images can contain anything, their length is given
    const [header, bytes] = /^\^GF[BC],(\d+),[^,]*,[^,]*,/i.exec(text) ?? [];
    if (header) {
      text = zpl.slice(start, start + header.length + Number(bytes));
      TOKENS.lastIndex = start + text.length;
    }
    const code = NAME.exec(text)?.[1].toUpperCase();
    if (!code) continue;
    text = text.replace(/[\r\n]+\s*$/, '');
    const name = text[0] + code;
    tokens.push({ code, name, text, start, end: start + text.length, parameters: text.slice(name.length) });
  }
  return tokens;
}

/** The parameters of a token, or of the last one with this code. */
export const parametersOf = (tokens, code) =>
  tokens
    .findLast((token) => token.code === code)
    ?.parameters.replace(/[\r\n]/g, '')
    .split(',')
    .map((value) => value.trim()) ?? [];

function kindOf(tokens) {
  const has = (test) => tokens.find(({ code }) => test.test(code))?.code;
  const shape = has(/^(?:G[BCDEFS]|XG|IM)$/);
  if (shape) return SHAPES[shape];
  if (has(BARCODE)) return 'barcode';
  return has(/^(?:F[DVN]|SN)$/) ? 'text' : 'other';
}

/** The barcode command of a field, or undefined. */
export const barcodeOf = (field) => field.tokens.findLast(({ code }) => BARCODE.test(code));

// The ZPL that prints one field on its own. What is white or reversed is black here, the canvas colors it.
function pieceOf(field, setup, stored) {
  const isBarcode = field.kind === 'barcode';
  const before = setup.filter(({ code }) => code !== 'LR' && (isBarcode || code !== 'BY')).map(({ text }) => text);
  const commands = field.tokens
    .filter(({ code }) => code !== 'FR' && code !== 'FS' && code !== 'LR' && !BETWEEN.test(code))
    .map(({ code, name, text }) => {
      if (!field.isWhite || !(code in WITH_COLOR)) return text;
      const values = text.slice(name.length).split(',');
      values[WITH_COLOR[code]] = 'B';
      return name + values;
    });
  const files = stored
    .filter(({ code, parameters }) =>
      code === 'DU' || /^[^,]*,[^,]*,\s*T/i.test(code === 'DY' ? parameters : '')
        ? [...setup, ...field.tokens].some((token) => FONT.test(token.code))
        : field.tokens.some((token) => RECALLS.test(token.code))
    )
    .map(({ text }) => `${text}\n`);
  return [...files, '^XA', ...before, ...commands, '^FS^XZ'].join('');
}

/**
 * The labels in ZPL. Each is { start, end, insertAt, width, length, tokens, fields }, with its size in dots, or
 * null when it does not set one. A field is:
 * - kind: text, barcode, box, circle, ellipse, diagonal, image, symbol or other
 * - tokens, start, end: its commands, and where they stand in the ZPL
 * - before: the settings before it that count for it
 * - x, y: its position in dots, without that of ^LH
 * - unit: the dots in one unit of ^MU
 * - isWhite, isReversed: how it is printed
 * - zpl: a label with only this field
 */
export function parse(zpl, { density = 8 } = {}) {
  const labels = [];
  const setup = [];
  const stored = [];
  let label = null;
  let group = [];
  let unit = 1;

  const closeField = () => {
    const first = group.findIndex(({ code }) => !SETUP.test(code) && !BETWEEN.test(code));
    const tokens = first < 0 ? [] : group.slice(first);
    const before = [...setup, ...group.slice(0, Math.max(first, 0)).filter(({ code }) => SETUP.test(code))];
    if (tokens.some(({ code }) => CONTENT.test(code))) {
      const [x, y] = parametersOf(tokens, tokens.findLast(({ code }) => /^F[OT]$/.test(code))?.code);
      const colored = tokens.find(({ code }) => code in WITH_COLOR);
      const field = {
        index: label.fields.length,
        kind: kindOf(tokens),
        tokens,
        before,
        start: tokens[0].start,
        end: tokens.at(-1).end,
        unit,
        x: Math.round((parseFloat(x) || 0) * unit),
        y: Math.round((parseFloat(y) || 0) * unit),
        isWhite: !!colored && colored.parameters.split(',')[WITH_COLOR[colored.code]]?.trim().toUpperCase() === 'W',
        isReversed:
          tokens.some(({ code }) => code === 'FR') ||
          before
            .findLast(({ code }) => code === 'LR')
            ?.parameters.trim()[0]
            ?.toUpperCase() === 'Y',
      };
      field.zpl = pieceOf(field, before, stored);
      label.fields.push(field);
    }
    setup.push(...group.filter(({ code }) => SETUP.test(code)));
    group = [];
  };

  for (const token of tokenize(zpl)) {
    const { code } = token;
    if (/^D[GUY]$/.test(code)) stored.push(token);
    if (code === 'XA') {
      if (label) continue;
      label = { start: token.start, end: zpl.length, insertAt: zpl.length, tokens: [], fields: [] };
      labels.push(label);
      unit = 1;
      continue;
    }
    if (!label) continue;
    if (code === 'XZ') {
      closeField();
      Object.assign(label, { end: token.end, insertAt: token.start });
      label = null;
      continue;
    }
    if (/^F[OT]$/.test(code) && group.some((other) => CONTENT.test(other.code))) closeField();
    label.tokens.push(token);
    group.push(token);
    if (code === 'MU')
      unit = { D: 1, M: density, I: density * 25.4 }[token.parameters.trim()[0]?.toUpperCase()] ?? unit;
    if (code === 'FS') closeField();
  }
  if (label) closeField();

  for (const each of labels) {
    each.width = parseInt(parametersOf(each.tokens, 'PW')[0], 10) || null;
    each.length = parseInt(parametersOf(each.tokens, 'LL')[0], 10) || null;
  }
  return labels;
}

function placeholders({ open, close }) {
  const [before, after] = [open, close].map((text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'));
  return new RegExp(`${before}\\s*([\\w.-]+?)\\s*${after}`, 'g');
}

/** The names of the variables in ZPL, such as {{name}}. */
export const variablesOf = (zpl, delimiters = DELIMITERS) => [
  ...new Set([...zpl.matchAll(placeholders(delimiters))].map(([, name]) => name)),
];

/**
 * The ZPL with the values of its variables. One without a value stays as it is, but not one whose value
 * is an empty text. Returns the text, and
 * toOriginal(offset), which finds the same place in the ZPL with the variables.
 */
export function fillInWithOffsets(zpl, values, delimiters = DELIMITERS) {
  const filled = []; // { start, end } in the text, and by how much the original is longer up to there
  let shift = 0;
  const text = zpl.replace(placeholders(delimiters), (placeholder, name, at) => {
    const value = Object.hasOwn(values, name) ? values[name].replace(/[\^~]/g, ' ') : placeholder;
    const start = at - shift;
    shift += placeholder.length - value.length;
    filled.push({ start, end: start + value.length, at, shift });
    return value;
  });
  const toOriginal = (offset) => {
    const last = filled.findLast(({ start }) => start <= offset);
    if (!last) return offset;
    return offset < last.end ? last.at : offset + last.shift;
  };
  return { text, toOriginal };
}

export const fillIn = (zpl, values, delimiters) => fillInWithOffsets(zpl, values, delimiters).text;

/** Whether a box is a line, filled or null: ^GB draws all of them. */
export function boxStyle(field) {
  const [width = 1, height = 1, thickness = 1] = parametersOf(field.tokens, 'GB').map(
    (value) => parseInt(value, 10) || 1
  );
  const [short, long] = [width, height].sort((a, b) => a - b);
  if (short > thickness) return null;
  return long >= 10 * thickness ? 'line' : 'filled';
}

/** A short name for a field, for the list of elements. */
export function describeField(field, content) {
  const names = { circle: 'Circle', ellipse: 'Ellipse', diagonal: 'Diagonal line', image: 'Image', symbol: 'Symbol' };
  if (field.kind === 'text') {
    const [number] = parametersOf(field.tokens, 'FN');
    return content || (number === undefined ? 'Empty text' : `Field ${number.replace(/".*/, '')}`);
  }
  if (field.kind === 'barcode') return `${BARCODES[barcodeOf(field).code]?.label ?? 'Barcode'}: ${content}`;
  if (field.kind === 'box') return { line: 'Line', filled: 'Filled box' }[boxStyle(field)] ?? 'Box';
  return names[field.kind] ?? field.tokens.find(({ code }) => CONTENT.test(code)).name;
}
