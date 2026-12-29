/** Barcodes that Labelize refuses or draws in another size, written so that it draws them. */
const { decodeHex, indicatorOf } = require('./hex');
const { groupFields, tokenize } = require('./tokens');
const { DOTS, followUnit } = require('./units');

// GS1 DataBar with a product number of its own: the height of UPC-A, UPC-E, EAN-13 and EAN-8 in modules. The parameter
// for the height does not count for them.
const RETAIL_HEIGHTS = { 7: 74, 8: 74, 9: 74, 10: 60 };
const MODULES = [
  [24, 6],
  [12, 3],
]; // from so many dots per mm on, when the parameter is left out

const dataOf = (tokens) => {
  const data = tokens.findLast(({ code }) => /^F[DV]$/.test(code));
  return data ? decodeHex(data.parameters.replace(/[\r\n]/g, ''), indicatorOf(tokens)) : '';
};

const CHANGES = {
  // MaxiCode: Labelize lacks full error correction (5) and the one that sets up scanners (6). Mode 4 is as large, and is
  // read the same
  BD: (values) => (/^[56]$/.test(values[0]) ? Object.assign(values, ['4']) : null),
  // MicroPDF417: mode 0 holds 8 digits, but Labelize writes so few as text, which only fits in the next size
  BF: (values, tokens) => {
    const isFirst = !values[2] || Number(values[2]) === 0;
    return isFirst && /^\d{6,8}$/.test(dataOf(tokens)) ? Object.assign(values, { 2: '1' }) : null;
  },
  BR: (values, tokens, { dpmm, unit }) => {
    const height = RETAIL_HEIGHTS[Number(values[1])];
    if (!height) return null;
    const size = parseInt(values[2], 10) || (MODULES.find(([density]) => dpmm >= density)?.[1] ?? 2);
    return Object.assign(values, { 4: (height * size) / unit.dots });
  },
};

function completeModes(zpl, dpmm) {
  if (!/\^B[DFR]/i.test(zpl)) return zpl;
  let unit = DOTS;
  return groupFields(tokenize(zpl))
    .flatMap((tokens) =>
      tokens.map((token) => {
        const { name, code, parameters } = token;
        if (name === '^MU') unit = followUnit(parameters, dpmm, unit);
        const values = name === `^${code}` && CHANGES[code] ? parameters.split(',').map((value) => value.trim()) : null;
        const changed = values && CHANGES[code](values, tokens, { dpmm, unit });
        return changed ? { text: name + Array.from(changed, (value) => value ?? '') } : token;
      })
    )
    .map(({ text }) => text)
    .join('');
}

module.exports = { completeModes };
