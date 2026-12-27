/**
 * Pictures of black and white dots, as an array of rows. Each row is an array that tells which dots are black.
 */

/** The rows of a part of an image { width, height, data }. A dot is black when it is darker than half. */
function readRows({ width, height, data }, left = 0, top = 0, right = width, bottom = height) {
  const rows = [];
  for (let y = top; y < Math.min(bottom, height); y++) {
    const row = [];
    for (let x = left; x < Math.min(right, width); x++) row.push(data[(y * width + x) * 4] < 128);
    rows.push(row);
  }
  return rows;
}

/** What is drawn on a part of an image: { rows, left, top } from the corner of the part, or null */
function readInk(image, left = 0, top = 0, right = image.width, bottom = image.height) {
  const { width, height, data } = image;
  const box = { left: Infinity, top: Infinity, right: 0, bottom: 0 };
  for (let y = top; y < Math.min(bottom, height); y++) {
    for (let x = left; x < Math.min(right, width); x++) {
      if (data[(y * width + x) * 4] >= 128) continue;
      if (x < box.left) box.left = x;
      if (x >= box.right) box.right = x + 1;
      if (y < box.top) box.top = y;
      box.bottom = y + 1;
    }
  }
  if (!box.right) return null;
  const rows = readRows(image, box.left, box.top, box.right, box.bottom);
  return { rows, left: box.left - left, top: box.top - top };
}

/** Takes away the white at the edges. Returns { rows, left, top }, or null if all is white. */
function trim(rows) {
  const top = rows.findIndex((row) => row.includes(true));
  if (top < 0) return null;
  const bottom = rows.findLastIndex((row) => row.includes(true));
  const inked = rows.slice(top, bottom + 1);
  const left = Math.min(...inked.map((row) => row.indexOf(true)).filter((x) => x >= 0));
  const right = Math.max(...inked.map((row) => row.lastIndexOf(true)));
  return { rows: inked.map((row) => row.slice(left, right + 1)), left, top };
}

/** Puts pictures { rows, left, top } on top of each other. left and top can be negative, also in the result. */
function combine(pictures) {
  const left = Math.min(...pictures.map((picture) => picture.left));
  const top = Math.min(...pictures.map((picture) => picture.top));
  const width = Math.max(...pictures.map((picture) => picture.left + picture.rows[0].length)) - left;
  const height = Math.max(...pictures.map((picture) => picture.top + picture.rows.length)) - top;
  const rows = Array.from({ length: height }, () => Array(width).fill(false));
  for (const picture of pictures) {
    picture.rows.forEach((row, y) =>
      row.forEach((isBlack, x) => {
        if (isBlack) rows[picture.top - top + y][picture.left - left + x] = true;
      })
    );
  }
  return { rows, left, top };
}

/** Where the black parts of a row are: [{ start, width }] */
function runsOf(row) {
  const runs = [];
  row.forEach((isBlack, x) => {
    if (!isBlack) return;
    if (row[x - 1]) runs.at(-1).width++;
    else runs.push({ start: x, width: 1 });
  });
  return runs;
}

/** The runs of columns that have a black dot */
const columnsOf = (rows) => runsOf(rows[0].map((_, x) => rows.some((row) => row[x])));

/** Turns a picture like a field: N, R, I or B. */
function turnRows(rows, turn) {
  const [length, thickness] = [rows[0].length, rows.length];
  const from = (width, height, dotAt) =>
    Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => dotAt(x, y)));
  if (turn === 'R') return from(thickness, length, (x, y) => rows[thickness - 1 - x][y]);
  if (turn === 'I') return from(length, thickness, (x, y) => rows[thickness - 1 - y][length - 1 - x]);
  if (turn === 'B') return from(thickness, length, (x, y) => rows[x][length - 1 - y]);
  return rows;
}

/** A picture as ^GF */
function toGraphicField(rows) {
  const bytesPerRow = Math.ceil(rows[0].length / 8);
  const bytes = Buffer.alloc(bytesPerRow * rows.length);
  rows.forEach((row, y) =>
    row.forEach((isBlack, x) => {
      if (isBlack) bytes[y * bytesPerRow + (x >> 3)] |= 128 >> (x % 8);
    })
  );
  return `^GFA,${bytes.length},${bytes.length},${bytesPerRow},${bytes.toString('hex').toUpperCase()}`;
}

module.exports = { readRows, readInk, trim, combine, runsOf, columnsOf, turnRows, toGraphicField };
