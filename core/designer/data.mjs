/** The data of fields (^FD, ^FV, ^SN): characters that are written with ^FH, line breaks, and variables such as {{name}}. */

const COMMANDS = /[\^~]/;
const ENDS_COUNTER = /[\^~,]/; // a comma ends the first value of ^SN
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
const escape = (character) => character.replace(/[^\w]/g, '\\$&');

/** Read the codes of ^FH in data. */
export function decode(data, hex, delimiters) {
  const codes = new RegExp(`(?:${escape(markOf(hex))}[0-9A-F]{2})+`, 'gi');
  const read = (match) =>
    new TextDecoder().decode(Uint8Array.from(match.match(/.{3}/g), (code) => parseInt(code.slice(1), 16)));
  return changeAround(data, delimiters, (text) => text.replace(codes, read));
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

/**
 * Write data so that a printer prints exactly that. A line break is a space, unless the field is a text box (^FB, ^TB).
 * hex is the ^FH of the field, if any, and code the command: SN for the first value of a counter. Variables stay, unless there are no delimiters. Returns { command, data }, where
 * command is a ^FH that the field needs before it.
 */
export function writeData(text, { hex, code, isBlock, delimiters }) {
  const data = text.replace(/\r\n?|\n/g, isBlock ? '\\&' : ' ');
  if (!hex && !needsHex(data, code)) return { command: '', data };
  const write = (part) => encode(part, markOf(hex), code === 'SN' ? ENDS_COUNTER : COMMANDS);
  return { command: hex ? '' : '^FH', data: delimiters ? changeAround(data, delimiters, write) : write(data) };
}
