/** The escape character of Data Matrix (^BX), which starts codes such as _1 for FNC1. */
const { indicatorOf, splitCodes } = require('./hex');
const { groupFields, tokenize } = require('./tokens');

const QUALITY = 2; // which parameters of ^BX
const ESCAPE = 6;

/** The escape character in the parameters of ^BX, or undefined without one: then the data has no codes. */
const escapeOf = (parameters) => parameters.split(',')[ESCAPE]?.trim()[0];

/** The data with _ as its escape character. indicator is that of ^FH, or null. */
function withUnderscore(data, indicator, escape) {
  const characters = splitCodes(data, indicator).flatMap(({ codes, text }) =>
    codes
      ? codes.map((code) => ({ text: String.fromCharCode(parseInt(code.slice(1), 16)), written: code }))
      : { text, written: text }
  );
  const underscore = indicator === '_' ? '_5F' : '_';
  let result = '';
  for (let i = 0; i < characters.length; i++) {
    const { text, written } = characters[i];
    if (text === escape) {
      const next = characters[++i];
      result += next?.text === escape ? written : underscore + (next?.written ?? '');
    } else result += text === '_' ? underscore + underscore : written;
  }
  return result;
}

/**
 * Writes the data of Data Matrix with the escape character _ where Labelize would use another one than a printer: it takes
 * _ without the parameter, and reads ~ as the start of a command.
 */
function fixEscapes(zpl) {
  if (!/\^BX/i.test(zpl)) return zpl;
  return groupFields(tokenize(zpl))
    .flatMap((tokens) => {
      const barcode = tokens.findLast(({ name }) => name === '^BX');
      const escape = barcode && escapeOf(barcode.parameters);
      if (!barcode || (escape && escape !== '~')) return tokens;
      const values = barcode.parameters.split(',');
      if (escape) values[ESCAPE] = '_';
      const hasCodes = values[QUALITY]?.trim() === '200'; // the older kinds have none
      const indicator = indicatorOf(tokens);
      return tokens.map(({ name, text, parameters }) => {
        if (name === '^BX') return { text: name + values };
        const isData = hasCodes && /^\^(?:F[DV]|SN)$/.test(name ?? '');
        return { text: isData ? name + withUnderscore(parameters, indicator, escape) : text };
      });
    })
    .map(({ text }) => text)
    .join('');
}

module.exports = { escapeOf, fixEscapes };
