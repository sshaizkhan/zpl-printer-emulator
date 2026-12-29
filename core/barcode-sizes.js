/**
 * What the size of a barcode is when its parameters are left out: the squares of Data Matrix (^BX) and the rows of
 * MicroPDF417 (^BF) follow from the height of ^BY, and PDF417 (^B7) is twice as wide as high. Labelize does it in another
 * way.
 */
const { readInk } = require('./raster');
const { groupFields, tokenize } = require('./tokens');
const { DOTS, followUnit } = require('./units');

const HEIGHT = 1; // which parameters of ^BX, ^BF and ^B7
const [COLUMNS, ROWS] = [3, 4]; // of ^B7
const MOST_COLUMNS = 30;
const MOST_ROWS = 144; // of all of them

const isLeftOut = (value) => !(parseFloat(value) > 0);

// How far a PDF417 is from being twice as wide as high, as measured with Labelary: a row counts as 3 modules high
const distanceOf = (columns, rows) => Math.abs((3 * rows) / (17 * columns + 70) - 0.5);

/**
 * Fills in what a label leaves out. draw(zpl, height) returns the image of a label, which is empty if it cannot be
 * drawn. height is that of the paper in dots.
 */
function completeSizes(zpl, dpmm, draw) {
  if (!/\^B[7FX]/i.test(zpl)) return zpl;
  let unit = DOTS;
  let height = 10; // of ^BY, in dots
  let charset = '';

  // With one dot for each row, the height of the barcode is how many there are
  function countRows({ name }, values, tokens) {
    const data = tokens.filter((token) => /^\^(?:F[DHV]|SN)$/.test(token.name ?? ''));
    const command = name + ['N', 1, ...values.slice(2)];
    const field = data.map(({ text }) => text).join('');
    return readInk(draw(`^XA${charset}^FO0,0^BY1${command}${field}^FS^XZ`, MOST_ROWS))?.rows.length;
  }

  function chooseColumns(barcode, values, tokens) {
    let best = { distance: Infinity };
    for (let columns = 1; columns <= MOST_COLUMNS; columns++) {
      const rows = countRows(barcode, Object.assign([...values], { [COLUMNS]: columns }), tokens);
      if (!rows) continue; // too much data for so few columns
      const distance = distanceOf(columns, rows);
      if (distance >= best.distance) break;
      best = { columns, distance };
    }
    return best.columns;
  }

  function complete(barcode, tokens) {
    const values = barcode.parameters.split(',').map((value) => value.trim());
    if (barcode.name === '^B7') {
      if (!isLeftOut(values[COLUMNS]) || !isLeftOut(values[ROWS])) return barcode;
      const columns = chooseColumns(barcode, values, tokens);
      if (!columns) return barcode;
      values[COLUMNS] = columns;
    } else {
      if (!isLeftOut(values[HEIGHT])) return barcode;
      const rows = countRows(barcode, values, tokens);
      if (!rows) return barcode;
      const dots = Math.max(Math.floor(height / rows), 1);
      values[HEIGHT] = unit.dots === 1 ? dots : (dots - 0.01) / unit.dots; // Labelize rounds up
    }
    return { ...barcode, text: barcode.name + values };
  }

  return groupFields(tokenize(zpl))
    .flatMap((tokens) =>
      tokens.map((token) => {
        const { name, parameters } = token;
        if (name === '^MU') unit = followUnit(parameters, dpmm, unit);
        if (name === '^CI') charset = token.text;
        if (name === '^BY') height = parseFloat(parameters.split(',')[2]) * unit.dots || height;
        return /^\^B[7FX]$/.test(name ?? '') ? complete(token, tokens) : token;
      })
    )
    .map(({ text }) => text)
    .join('');
}

module.exports = { completeSizes };
