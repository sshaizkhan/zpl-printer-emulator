/** The modes of Code 128 (^BC) and the codes in its data, such as >; for subset C and >8 for FNC1. */
const { indicatorOf, splitCodes } = require('./hex');
const { groupFields, tokenize } = require('./tokens');

const START = /^>[9:;]/;
const OTHER_SUBSETS = />[579;]/; // codes for the subsets A and C, whose data is digits
const MODE = 5; // which parameter of ^BC
const SPECIAL = { '>': '>0', '^': '><', '~': '>=' }; // codes of characters in subset B

/** The mode in the parameters of ^BC. */
const modeOf = (parameters) => parameters.split(',')[MODE]?.trim()[0]?.toUpperCase() ?? 'N';

/** Whether the data has codes. In the modes A and U, > is a character unless the data starts with a start code. */
const hasCodes = (mode, data) => !/[AU]/.test(mode) || START.test(data);

// The bytes of data, one character each
const toBytes = (data, indicator) =>
  splitCodes(data, indicator)
    .map(({ codes, text }) =>
      codes ? Buffer.from(codes.map((code) => parseInt(code.slice(1), 16))) : Buffer.from(text)
    )
    .map((bytes) => bytes.toString('latin1'))
    .join('');

// A byte in subset B: >4 is for one character of subset A, which is written with two digits, and >6 adds 128 to the next
function encodeByte(character) {
  const byte = character.charCodeAt(0);
  if (byte >= 128) return `>6${encodeByte(String.fromCharCode(byte - 128))}`;
  return byte < 32 ? `>4${byte + 64}` : (SPECIAL[character] ?? character);
}

/**
 * Writes fields for mode N where Labelize would not do what a printer does: it prints codes in the modes A and U, and
 * refuses bytes that are not ASCII.
 */
function readCodes(zpl) {
  if (!/\^BC/i.test(zpl)) return zpl;
  return groupFields(tokenize(zpl))
    .flatMap((tokens) => {
      const barcode = tokens.findLast(({ name }) => name === '^BC');
      const data = tokens.findLast(({ name }) => name === '^FD' || name === '^FV');
      if (!barcode || !data) return tokens;
      const mode = modeOf(barcode.parameters);
      const bytes = toBytes(data.parameters.trimStart(), indicatorOf(tokens));
      const isManual = hasCodes(mode, bytes);
      const hasBytes = /[AN]/.test(mode) && /[^\0-\x7f]/.test(bytes) && !(isManual && OTHER_SUBSETS.test(bytes));
      if (!hasBytes && !(isManual && /[AU]/.test(mode))) return tokens;
      const parameters = barcode.parameters.split(',').map((value, i) => (i === MODE ? 'N' : value));
      return tokens.map((token) => {
        if (token === barcode) return { text: `^BC${parameters}` };
        if (!hasBytes) return token;
        if (token === data) return { text: data.name + bytes.replace(isManual ? /[^\0-\x7f]/g : /[^]/g, encodeByte) };
        return { text: token.name === '^FH' ? '' : token.text };
      });
    })
    .map(({ text }) => text)
    .join('');
}

module.exports = { SPECIAL, START, hasCodes, modeOf, readCodes };
