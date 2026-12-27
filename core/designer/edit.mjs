/** Changes to the ZPL of a design. All return the new ZPL, and leave the rest of it as it was. */
import { BARCODES } from './barcodes.mjs';
import { barcodeOf, DELIMITERS, parametersOf, SETUP, variablesOf } from './parse.mjs';

const DATA = /^(?:F[DV]|SN)$/;
const NUMERIC = /^B[E8U912KR]$/; // barcodes
const DRAWS = /^(?:F[DVN]|SN|G[BCDEFS]|XG|IM|IL|XF)$/;

/** edits: [{ start, end, text }], which do not overlap. */
function apply(zpl, edits) {
  let result = zpl;
  for (const { start, end, text } of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) {
    result = result.slice(0, start) + text + result.slice(end);
  }
  return result;
}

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

// Before what the field prints, or before its barcode
function insertInField(zpl, field, text) {
  const { start } = barcodeOf(field) ?? field.tokens.find(({ code }) => DRAWS.test(code));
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

/** Move fields. moves: [{ field, dx, dy }] in dots. */
export function moveFields(zpl, moves) {
  const written = (dots, unit) => (unit === 1 ? Math.round(dots) : Math.round((dots / unit) * 1000) / 1000);
  return apply(
    zpl,
    moves.map(({ field, dx, dy }) => {
      const token = field.tokens.findLast(({ code }) => /^F[OT]$/.test(code));
      const [, , ...rest] = token ? parametersOf([token], token.code) : [];
      const [x, y] = [field.x + dx, field.y + dy].map((value) => written(Math.max(value, 0), field.unit));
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
    const values = Object.assign(parametersOf([barcode], barcode.code), { [BARCODES[barcode.code].height]: height });
    edits.push({ ...barcode, text: `^${barcode.code}${join(values)}` });
  }
  if (width !== undefined) {
    const own = field.tokens.findLast(({ code }) => code === 'BY');
    const [, ...rest] = parametersOf([...field.before, ...field.tokens], 'BY');
    const text = `^BY${join([width, ...rest])}`;
    edits.push(own ? { ...own, text } : { start: barcode.start, end: barcode.start, text });
    const next = fields.slice(field.index + 1).find((other) => other.kind === 'barcode');
    if (!own && next && !hasOwnWidth(next, field)) {
      const { start } = barcodeOf(next);
      edits.push({ start, end: start, text: `^BY${join(parametersOf(field.before, 'BY')) || '2'}` });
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

/** Add the ZPL of fields at the end of a label. */
export function addFields(zpl, label, commands) {
  const before = zpl.slice(0, label.insertAt);
  const text = `${/\n\s*$/.test(before) ? '' : '\n'}${commands.join('\n')}\n`;
  return apply(zpl, [{ start: label.insertAt, end: label.insertAt, text }]);
}

/** The ZPL of a field that does not need the settings before it. */
export function copyField({ tokens, before, kind }) {
  const relevant = { barcode: ['FW', 'BY'], text: ['FW', 'CF'] }[kind] ?? [];
  const settings = relevant.map((code) => before.findLast((token) => token.code === code)?.text ?? '');
  const text = tokens.map((token) => token.text).join('');
  return `${settings.join('')}${text}${/\^FS$/i.test(text) ? '' : '^FS'}`;
}

/** Swap a field with the one before (-1) or after it (1), which prints it below or above that one. */
export function reorderField(zpl, fields, field, step) {
  const other = fields[field.index + step];
  if (!other) return zpl;
  return apply(zpl, [
    { ...field, text: zpl.slice(other.start, other.end) },
    { ...other, text: zpl.slice(field.start, field.end) },
  ]);
}

/** Change a setting of the label, such as ^PW. null removes it. */
export function setLabelCommand(zpl, label, code, value) {
  const token = label.tokens.findLast((other) => other.code === code);
  const text = value === null ? '' : `^${code}${value}`;
  if (token) {
    const [, ...rest] = code === 'LL' ? parametersOf([token], code) : [];
    return apply(zpl, [{ ...token, text: text && [text, ...rest].join(',') }]);
  }
  const at = label.start + 3; // after ^XA
  return text ? apply(zpl, [{ start: at, end: at, text: `\n${text}` }]) : zpl;
}

const isBlock = (field) => field.tokens.some(({ code }) => code === 'FB' || code === 'TB');

/** The text of a field as a person writes it: without the codes of ^FH, ^FB and QR codes. */
export function readContent(field) {
  const data = field.tokens.findLast(({ code }) => DATA.test(code));
  if (!data) return '';
  let text = data.parameters.replace(/[\r\n]/g, '');
  if (data.code === 'SN') [text] = text.split(',');
  const hex = field.tokens.find(({ code }) => code === 'FH');
  if (hex) {
    const mark = hex.parameters.trim()[0] ?? '_';
    const codes = new RegExp(`(?:${mark.replace(/[^\w]/g, '\\$&')}[0-9A-F]{2})+`, 'gi');
    const decode = (match) => Uint8Array.from(match.match(/.{3}/g), (code) => parseInt(code.slice(1), 16));
    text = text.replace(codes, (match) => new TextDecoder().decode(decode(match)));
  }
  if (barcodeOf(field)?.code === 'BQ') return text.replace(/^[HQML]?[AM],/i, '');
  return isBlock(field) ? text.replaceAll('\\&', '\n') : text;
}

/**
 * Change the text of a field. Characters that would start a command are written with ^FH. data is the command to
 * replace, which can also be ^FN.
 */
export function writeContent(zpl, field, content, data = field.tokens.findLast(({ code }) => DATA.test(code))) {
  let text = isBlock(field) ? content.replace(/\r?\n/g, '\\&') : content.replace(/[\r\n]+/g, ' ');
  if (barcodeOf(field)?.code === 'BQ') text = `${/^[HQML]?[AM],/i.exec(data?.parameters ?? '')?.[0] ?? 'QA,'}${text}`;
  const hex = field.tokens.find(({ code }) => code === 'FH');
  const mark = hex?.parameters.trim()[0] ?? '_';
  const needsHex = /[\^~]/.test(text);
  if (hex || needsHex) {
    const toHex = (character) => `${mark}${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;
    text = [...text]
      .map((character) => ('^~'.includes(character) || character === mark ? toHex(character) : character))
      .join('');
  }
  if (!data) return insertInField(zpl, field, `^FD${text}`);
  if (data.code === 'SN') text = [text, ...parametersOf([data], 'SN').slice(1)].join(',');
  return replaceCommand(zpl, data, `${needsHex && !hex ? '^FH' : ''}${data.code === 'FN' ? '^FD' : data.name}${text}`);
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
export const fromSlot = (zpl, field, content) => writeContent(zpl, field, content, slotToken(field));
const slotToken = (field) => field.tokens.findLast(({ code }) => code === 'FN');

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
  parameters[0] = values[0]?.[0] ?? 'N';
  if (!next.command) {
    parameters[next.height] = old.text ? values[old.height] || '100' : '100';
    parameters[next.text] = (old.text && values[old.text]) || 'Y';
    parameters[next.above] = (old.text && values[old.above]) || 'N';
  }
  const data = field.tokens.findLast(({ code: other }) => other === 'FD' || other === 'FV');
  const edits = [{ ...token, text: `^${code}${join(parameters)}` }];
  if (data) {
    const content = token.code === 'BQ' ? data.parameters.replace(/^[HQML]?[AM],/i, '') : data.parameters;
    const isKept =
      variablesOf(content, delimiters).length > 0 ||
      (code === 'B3' ? /^[\dA-Z\-. $/+%]*$/ : NUMERIC.test(code) ? /^$/ : /./).test(content);
    edits.push({ ...data, text: `^FD${code === 'BQ' ? 'QA,' : ''}${isKept ? content : next.sample}` });
  }
  return apply(zpl, edits);
}
