/** The modes of Code 128 (^BC) and the codes in its data, such as >; for subset C and >8 for FNC1. */
const { decodeHex, indicatorOf } = require('./hex');
const { groupFields, tokenize } = require('./tokens');

const START = /^>[9:;]/;
const MODE = 5; // which parameter of ^BC

/** The mode in the parameters of ^BC. */
const modeOf = (parameters) => parameters.split(',')[MODE]?.trim()[0]?.toUpperCase() ?? 'N';

/** Whether the data has codes. In the modes A and U, > is a character unless the data starts with a start code. */
const hasCodes = (mode, data) => !/[AU]/.test(mode) || START.test(data);

/** Makes the fields of modes A and U that have codes those of mode N, because Labelize would print the codes. */
function readCodes(zpl) {
  if (!/\^BC/i.test(zpl)) return zpl;
  return groupFields(tokenize(zpl))
    .flatMap((tokens) => {
      const barcode = tokens.findLast(({ name }) => name === '^BC');
      const mode = barcode && modeOf(barcode.parameters);
      const data = tokens.findLast(({ name }) => name === '^FD' || name === '^FV')?.parameters.trimStart() ?? '';
      const hex = indicatorOf(tokens);
      if (!/[AU]/.test(mode ?? '') || !hasCodes(mode, hex ? decodeHex(data, hex) : data)) return tokens;
      const parameters = barcode.parameters.split(',').map((value, i) => (i === MODE ? 'N' : value));
      return tokens.map((token) => (token === barcode ? { ...token, text: `^BC${parameters}` } : token));
    })
    .map(({ text }) => text)
    .join('');
}

module.exports = { START, hasCodes, modeOf, readCodes };
