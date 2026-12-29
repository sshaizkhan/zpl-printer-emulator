/**
 * The characters of code page 850 that font 0 of Labelize lacks: lines and blocks. Bytes of UTF-8 are printed as these
 * without ^CI28. They are a small TrueType font, which is linked to font 0 where a label needs it.
 */

// The rectangles of each character: left, top, right and bottom, in a square of 200 with the baseline at 150
const CHARACTERS = {
  '─': '0 94 200 106',
  '│': '93 0 105 200',
  '┌': '93 94 105 200, 105 94 200 106',
  '┐': '0 94 93 106, 93 94 105 200',
  '└': '93 0 105 106, 105 94 200 106',
  '┘': '0 94 93 106, 93 0 105 106',
  '├': '93 0 105 200, 105 94 200 106',
  '┤': '0 94 93 106, 93 0 105 200',
  '┬': '0 94 200 106, 93 106 105 200',
  '┴': '93 0 105 94, 0 94 200 106',
  '┼': '93 0 105 94, 0 94 200 106, 93 106 105 200',
  '═': '0 75 200 87, 0 112 200 124',
  '║': '74 0 87 200, 112 0 124 200',
  '╔': '74 75 200 87, 74 87 87 200, 112 112 200 124, 112 124 124 200',
  '╗': '0 75 124 87, 112 87 124 200, 0 112 87 124, 74 124 87 200',
  '╚': '74 0 87 112, 74 112 200 124, 112 0 124 75, 112 75 200 87',
  '╝': '112 0 124 112, 0 112 124 124, 74 0 87 75, 0 75 87 87',
  '╠': '74 0 87 200, 112 0 124 75, 112 75 200 87, 112 112 200 124, 112 124 124 200',
  '╣': '112 0 124 200, 74 0 87 75, 0 75 87 87, 0 112 87 124, 74 124 87 200',
  '╦': '0 75 200 87, 0 112 87 124, 74 124 87 200, 112 112 200 124, 112 124 124 200',
  '╩': '0 112 200 124, 74 0 87 75, 0 75 87 87, 112 0 124 75, 112 75 200 87',
  '╬':
    '74 0 87 75, 0 75 87 87, 112 0 124 75, 112 75 200 87, ' +
    '0 112 87 124, 74 124 87 200, 112 112 200 124, 112 124 124 200',
  '▀': '0 0 200 100',
  '▄': '0 100 200 200',
  '█': '0 0 200 200',
  '■': '0 0 200 200',
  '░': checks((x, y) => x % 2 === 0 && y % 2 === 0),
  '▒': checks((x, y) => x % 2 === y % 2),
  '▓': checks((x, y) => x % 2 === 0 || y % 2 === 0),
  '‗': '0 169 100 179, 0 189 100 200',
};
const HALF_WIDTH = '‗';
const NEEDED = new RegExp(`[${Object.keys(CHARACTERS).join('')}]`);
const FILE = 'R:ZPLBOX.TTF';

function checks(isBlack) {
  const cells = Array.from({ length: 36 }, (_, i) => [i % 6, Math.floor(i / 6)]);
  const corners = ([x, y]) => [x, y, x + 1, y + 1].map((value) => Math.round((value * 200) / 6));
  return cells
    .filter(([x, y]) => isBlack(x, y))
    .map((cell) => corners(cell).join(' '))
    .join();
}

// Big-endian numbers of so many bytes each
function pack(...numbers) {
  const parts = numbers.map(([size, ...values]) => {
    const data = Buffer.alloc(size * values.length);
    values.forEach((value, i) =>
      size === 4 ? data.writeInt32BE(value | 0, i * 4) : data.writeInt16BE((value << 16) >> 16, i * 2)
    );
    return data;
  });
  return Buffer.concat(parts);
}

const UNITS = 1000; // of an em
const toUnits = ([left, top, right, bottom]) => [left * 5, (150 - bottom) * 5, right * 5, (150 - top) * 5];

function outline(rectangles) {
  const boxes = rectangles.split(',').map((text) => toUnits(text.trim().split(' ').map(Number)));
  const points = boxes.flatMap(([left, low, right, high]) => [
    [left, low],
    [left, high],
    [right, high],
    [right, low],
  ]);
  const steps = (axis) => points.map((point, i) => point[axis] - (points[i - 1]?.[axis] ?? 0));
  const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
  return Buffer.concat([
    pack([2, boxes.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]),
    pack([2, ...boxes.map((_, i) => i * 4 + 3), 0]),
    Buffer.alloc(points.length, 1), // each point is on the outline
    pack([2, ...steps(0), ...steps(1)]),
  ]);
}

function createFont() {
  const letters = Object.keys(CHARACTERS).sort();
  const glyphs = [Buffer.alloc(0), ...letters.map((letter) => outline(CHARACTERS[letter]))];
  const offsets = glyphs.reduce((all, glyph) => [...all, all.at(-1) + glyph.length], [0]);
  const widths = [UNITS, ...letters.map((letter) => (letter === HALF_WIDTH ? UNITS / 2 : UNITS))];
  const tables = {
    cmap: pack(
      [2, 0, 1, 3, 10],
      [4, 12],
      [2, 12, 0],
      [4, 16 + letters.length * 12, 0, letters.length],
      [4, ...letters.flatMap((letter, i) => [letter.charCodeAt(0), letter.charCodeAt(0), i + 1])]
    ),
    glyf: Buffer.concat(glyphs),
    head: pack(
      [4, 0x10000, 0x10000, 0, 0x5f0f3cf5],
      [2, 0, UNITS],
      [4, 0, 0, 0, 0],
      [2, 0, -250, UNITS, 750, 0, 8, 2, 1, 0]
    ),
    hhea: pack([4, 0x10000], [2, 750, -250, 0, UNITS, 0, 0, UNITS, 1, 0, 0, 0, 0, 0, 0, 0, glyphs.length]),
    hmtx: pack([2, ...widths.flatMap((width) => [width, 0])]),
    loca: pack([4, ...offsets]),
    maxp: pack([4, 0x10000], [2, glyphs.length, 72, 18, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]),
  };
  const names = Object.keys(tables);
  let end = 12 + names.length * 16;
  const directory = names.map((name) => {
    const entry = Buffer.concat([Buffer.from(name), pack([4, 0, end, tables[name].length])]); // without a checksum
    end += Math.ceil(tables[name].length / 4) * 4;
    return entry;
  });
  const padded = Object.values(tables).flatMap((table) => [table, Buffer.alloc(-table.length & 3)]);
  return Buffer.concat([pack([4, 0x10000], [2, names.length, 64, 2, 48]), ...directory, ...padded]);
}

let command;
/** Gives font 0 these characters in a label that has some of them. */
function linkBoxFont(zpl) {
  if (!NEEDED.test(zpl)) return zpl;
  if (!command) {
    const font = createFont();
    command = `~DY${FILE.replace('.TTF', '')},A,T,${font.length},,${font.toString('hex').toUpperCase()}`;
  }
  return command + zpl.replace(/\^XA/i, `$&^FL${FILE},Z:0.FNT,1`);
}

module.exports = { linkBoxFont };
