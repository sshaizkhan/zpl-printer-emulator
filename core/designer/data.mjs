/** The data of fields (^FD, ^FV, ^SN): characters that are written with ^FH, line breaks, and variables such as {{name}}. */

const COMMANDS = /[\^~\r\n]/;
const ENDS_COUNTER = /[\^~,\r\n]/; // a comma ends the first value of ^SN
/** What a QR code has before its data: the error correction, and how to read what follows. */
export const QR_PREFIX = /^([HQML]?)(A,|M,[NAK]|M,B\d{4})/i;

/** Finds variables, whose name is the first group. */
export function placeholders({ open, close }) {
  const [before, after] = [open, close].map((text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'));
  return new RegExp(`${before}\\s*([\\w.-]+?)\\s*${after}`, 'g');
}

// Change a text, but not the names of the variables in it
function changeAround(text, delimiters, change) {
  let result = '';
  let from = 0;
  for (const { 0: variable, index } of text.matchAll(placeholders(delimiters))) {
    result += change(text.slice(from, index)) + variable;
    from = index + variable.length;
  }
  return result + change(text.slice(from));
}

/** A ^FH without a character of its own. */
export const DEFAULT_HEX = { parameters: '' };

// The character that starts a code, by the ^FH of a field
const markOf = (hex) => hex?.parameters.trim()[0] ?? '_';
const escape = (character) => character.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

// What the bytes 80 to AF are with ^CI0 to ^CI13. Those after them are printed as in Latin-1.
const FIRST_SINGLE = 0x80;
const SINGLE_BYTES = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»';
const isSingleByte = (charset) => Number(charset) <= 13;

// The characters of codes that follow each other: UTF-8 if all of them are, and else one for each byte
function readCodes(codes, charset) {
  const bytes = Uint8Array.from(codes, (code) => parseInt(code.slice(1), 16));
  let characters;
  try {
    characters = [...new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)];
  } catch {
    const single = (byte) => (isSingleByte(charset) && SINGLE_BYTES[byte - FIRST_SINGLE]) || String.fromCharCode(byte);
    return Array.from(bytes, (byte, i) => ({ text: single(byte), written: codes[i] }));
  }
  let from = 0;
  return characters.map((text) => {
    const start = from;
    from += new TextEncoder().encode(text).length;
    return { text, written: codes.slice(start, from).join('') };
  });
}

/**
 * The characters of data, and how each is written in the ZPL: [{ text, written }]. A variable is one of them. hex is the
 * ^FH of the field, if any, and charset the number of its ^CI.
 */
export function readData(data, { hex, delimiters, charset }) {
  const mark = escape(markOf(hex));
  const parts = new RegExp(`${hex ? `((?:${mark}[0-9A-F]{2})+)|` : '()'}[^]`, 'giu');
  const found = [];
  const read = (text) => {
    for (const [written, codes] of text.matchAll(parts))
      found.push(...(codes ? readCodes(codes.match(/.{3}/g), charset) : [{ text: written, written }]));
    return text;
  };
  let from = 0;
  for (const { 0: variable, index } of data.matchAll(placeholders(delimiters))) {
    read(data.slice(from, index));
    found.push({ text: variable, written: variable });
    from = index + variable.length;
  }
  read(data.slice(from));
  return found;
}

/** The same characters with "\n" for each line break, which can be written in several ways. */
export function joinLines(characters, isBlock) {
  const lines = [];
  for (const { text, written } of characters) {
    const last = lines.at(-1);
    const isBreak = last && ((last.text === '\r' && text === '\n') || (isBlock && last.text === '\\' && text === '&'));
    if (isBreak) lines.pop();
    lines.push(isBreak ? { text: '\n', written: last.written + written } : { text, written });
  }
  return lines.map(({ text, written }) => ({ text: text === '\r' ? '\n' : text, written }));
}

const encode = (text, mark, special) =>
  text.replace(/[^]/g, (character) =>
    special.test(character) || character === mark
      ? `${mark}${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
      : character
  );

/** Whether a text can only be printed with ^FH. code: the command that has it. */
export const needsHex = (text, code) => (code === 'SN' ? ENDS_COUNTER : COMMANDS).test(text);

/** Finds \\& in data, whose backslash can be a code of ^FH. */
export const newLines = (hex) => new RegExp(`(?:\\\\${hex ? `|${escape(markOf(hex))}5C` : ''})&`, 'gi');

/** A text with the line breaks of a field, see lineBreakOf(). */
export const breakLines = (text, lineBreak) => text.replace(/\r\n?|\n/g, () => lineBreak);

/**
 * Write data so that a printer prints exactly that. hex is the ^FH of the field, if any, code the command: SN for the
 * first value of a counter, and lineBreak what lineBreakOf() returns. Variables stay, unless there are no delimiters.
 * Returns { command, data }, where command is a ^FH that the field needs before it.
 */
export function writeData(text, { hex, code, lineBreak, delimiters }) {
  const data = breakLines(text, lineBreak);
  if (!hex && !needsHex(data, code)) return { command: '', data };
  const write = (part) => encode(part, markOf(hex), code === 'SN' ? ENDS_COUNTER : COMMANDS);
  return { command: hex ? '' : '^FH', data: delimiters ? changeAround(data, delimiters, write) : write(data) };
}

/**
 * The same for data that has changed: what is the same at its start and end stays as it was written, such as _82 for é.
 * old: its characters before. Returns null if that cannot be read as the new text.
 */
export function rewriteData(old, text, options) {
  let start = 0;
  let from = 0;
  while (start < old.length && text.startsWith(old[start].text, from)) from += old[start++].text.length;
  let end = old.length;
  let to = text.length;
  while (end > start && to - old[end - 1].text.length >= from && text.endsWith(old[end - 1].text, to))
    to -= old[--end].text.length;
  const written = (characters) => characters.map((character) => character.written).join('');
  const { data } = writeData(text.slice(from, to), options);
  const changed = written(old.slice(0, start)) + data + written(old.slice(end));
  const lines = joinLines(readData(changed, options), options.lineBreak === '\\&');
  return lines.map((character) => character.text).join('') === breakLines(text, '\n') ? changed : null;
}
