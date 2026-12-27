/** Draws the stacked kinds of GS1 DataBar with rows of the height that a printer gives them. */
const { readRows } = require('./raster');

// The height of a row in modules. Between the rows with data are separators.
const ROW_HEIGHTS = {
  3: (row, separator) => [5, separator, 7][row],
  4: (row, separator) => (row % 4 ? separator : 33),
  6: (row) => (row % 4 ? 1 : 34),
};

/**
 * Returns the rows of dots of a barcode, each an array that tells which dots are black, or null if it is not
 * stacked. draw() returns the image of it with modules of one dot and rows of one module.
 */
function drawStacked(variant, module, separator, draw) {
  const heightOf = ROW_HEIGHTS[variant];
  if (!heightOf) return null;
  const rows = readRows(draw());
  const end = rows.findIndex((row) => !row.includes(true));
  if (end >= 0) rows.length = end;
  const width = Math.max(0, ...rows.map((row) => row.lastIndexOf(true) + 1));
  // Separators differ from the data, so this is one with a single row
  if (rows.length < 3 || rows[0].every((dark, x) => dark === rows[1][x])) return null;

  return rows.flatMap((row, i) => {
    const dots = Array.from({ length: width * module }, (_, x) => row[Math.floor(x / module)]);
    return Array(heightOf(i, separator) * module).fill(dots);
  });
}

module.exports = { drawStacked };
