/** The data of QR codes (^BQ). */
const { indicatorOf, splitCodes } = require('./hex');
const { groupFields, tokenize } = require('./tokens');

const AUTOMATIC = /^((?:D\d{4}[\dA-F]{2},)?[HQML]?)A,/i; // with the header of a code that is one of several

/** The same data in byte mode, or null if it is not in automatic mode or has no |. indicator is that of ^FH, or null. */
function inByteMode(data, indicator) {
  const bytes = splitCodes(data.replace(/[\r\n]/g, ''), indicator).flatMap(({ codes, text }) =>
    codes
      ? codes.map((code) => ({ text: String.fromCharCode(parseInt(code.slice(1), 16)), written: code, size: 1 }))
      : { text, written: text, size: Buffer.byteLength(text) }
  );
  const [prefix, level] = AUTOMATIC.exec(bytes.map(({ text }) => text).join('')) ?? [];
  const rest = bytes.slice(prefix?.length);
  if (!prefix || !rest.some(({ text }) => text === '|')) return null;
  const count = rest.reduce((sum, { size }) => sum + size, 0);
  return `${level}M,B${String(count).padStart(4, '0')}${rest.map(({ written }) => written).join('')}`;
}

/** Writes the data of QR codes in byte mode where it has a |, which Labelize leaves out in automatic mode. */
function keepBars(zpl) {
  if (!/\^BQ/i.test(zpl) || !/\||7C/i.test(zpl)) return zpl;
  return groupFields(tokenize(zpl))
    .flatMap((tokens) => {
      if (!tokens.some(({ name }) => name === '^BQ')) return tokens;
      const indicator = indicatorOf(tokens);
      return tokens.map((token) => {
        const isData = token.name === '^FD' || token.name === '^FV';
        const data = isData ? inByteMode(token.parameters, indicator) : null;
        return data === null ? token : { text: token.name + data };
      });
    })
    .map(({ text }) => text)
    .join('');
}

module.exports = { keepBars };
