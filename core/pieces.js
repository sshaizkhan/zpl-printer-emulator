/** Draws the fields of a label one by one, so that the designer can move them on its canvas. */
const { PNG } = require('pngjs');
const { splitFormats } = require('./formats');
const { completePositions, render } = require('./render');
const { withGraphics } = require('./storage');
const { dpi } = require('./units');

const DARK = 128;

// The printed part of an image: { x, y, width, height, bits }, where bits has one bit for each dot, 1 is black
function crop(png) {
  const { width, height, data } = PNG.sync.read(png);
  const isDark = (x, y) => data[(y * width + x) * 4] < DARK;
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isDark(x, y)) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = y;
    }
  }
  if (right < 0) return null;
  const piece = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  const row = Math.ceil(piece.width / 8);
  const bits = Buffer.alloc(row * piece.height);
  for (let y = 0; y < piece.height; y++) {
    for (let x = 0; x < piece.width; x++) {
      if (isDark(left + x, top + y)) bits[y * row + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { ...piece, bits: bits.toString('base64') };
}

const paperOf = (density, width, height) => {
  const toInches = (dots) => Math.ceil((dots / dpi(density)) * 1000 - 1e-6) / 1000;
  return { density, width: toInches(width), height: toInches(height), unit: '1' };
};

// The last label of the ZPL, with what it recalls: what process() of Storage returns, or { error }
function fillIn(zpl, storage) {
  const own = storage.clone();
  const formats = /\^DF/i.test(zpl) ? splitFormats(zpl).map((format) => format.zpl ?? '') : [zpl];
  const results = formats.map((format) => own.process(format));
  const [error] = results.flatMap(({ errors }) => errors);
  return error ? { error } : results.at(-1);
}

/**
 * Draw ZPL that prints one field. storage has the files that it recalls, which can also stand before it, and width and
 * height are the size of the label in dots. Resolves to the printed part, { error }, or null when nothing is printed.
 */
async function drawPiece(zpl, { storage, density, width, height }) {
  const processed = fillIn(zpl, storage);
  if (processed.error) return { error: processed.error };
  try {
    const complete = await withGraphics(processed.zpl ?? '', processed.graphics);
    return crop(await render(complete, paperOf(density, width, height)));
  } catch (err) {
    return err.message === 'This ZPL prints nothing' ? null : { error: err.message.replace(/^Render error: /, '') };
  }
}

/** The same for one label, which gets the coordinates that each ^FT leaves out. It has no graphics before it then. */
async function completePlaces(zpl, { storage, density, width, height }) {
  const { zpl: label, graphics = [] } = fillIn(zpl, storage);
  const complete = await completePositions(await withGraphics(label ?? '', graphics), paperOf(density, width, height));
  return complete.slice(Math.max(complete.search(/\^XA/i), 0));
}

module.exports = { completePlaces, drawPiece };
