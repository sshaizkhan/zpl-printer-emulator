/** Draws the stacked kinds of GS1 DataBar with rows of the height that a printer gives them. */
const isDark = ({ width, data }, x, y) => data[(y * width + x) * 4] < 128;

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
  const image = draw();
  const rows = [];
  let width = 0;
  for (let y = 0; y < image.height; y++) {
    const row = Array.from({ length: image.width }, (_, x) => isDark(image, x, y));
    if (!row.includes(true)) break;
    width = Math.max(width, row.lastIndexOf(true) + 1);
    rows.push(row);
  }
  // Separators differ from the data, so this is one with a single row
  if (rows.length < 3 || rows[0].every((dark, x) => dark === rows[1][x])) return null;

  return rows.flatMap((row, i) => {
    const dots = Array.from({ length: width * module }, (_, x) => row[Math.floor(x / module)]);
    return Array(heightOf(i, separator) * module).fill(dots);
  });
}

/** Such a barcode as ^GF, turned like the field: N, R, I or B. */
function toGraphicField(rows, turn) {
  const [length, thickness] = [rows[0].length, rows.length];
  const dotAt =
    {
      R: (x, y) => rows[thickness - 1 - x][y],
      I: (x, y) => rows[thickness - 1 - y][length - 1 - x],
      B: (x, y) => rows[x][length - 1 - y],
    }[turn] ?? ((x, y) => rows[y][x]);
  const [width, height] = /[RB]/.test(turn) ? [thickness, length] : [length, thickness];
  const bytesPerRow = Math.ceil(width / 8);
  const bytes = Buffer.alloc(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (dotAt(x, y)) bytes[y * bytesPerRow + (x >> 3)] |= 128 >> (x % 8);
  }
  return `^GFA,${bytes.length},${bytes.length},${bytesPerRow},${bytes.toString('hex').toUpperCase()}`;
}

module.exports = { drawStacked, toGraphicField };
