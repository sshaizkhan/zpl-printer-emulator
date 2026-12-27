/** Reads the barcodes of a label back, to find those that a scanner cannot read. */
const { PNG } = require('pngjs');
const { loadZxing } = require('../zxing');

const MAX_BARCODES = 40; // of one label
const SCALE = 2; // bars of only one dot are too thin for the reader
const DARK = 128;
const THIN = 0.15; // mm. Some scanners need more than this.
const DEFAULT_SIZE = 2; // dots, without ^BY

// What the reader calls the barcode of a command. It does not know those that are missing here.
const FORMATS = {
  B0: ['Aztec'],
  B2: ['ITF'],
  B3: ['Code39'],
  B7: ['PDF417'],
  B8: ['EAN8'],
  B9: ['UPCE'],
  BA: ['Code93'],
  BC: ['Code128'],
  BD: ['MaxiCode'],
  BE: ['EAN13'],
  BF: ['MicroPDF417'],
  BK: ['Codabar'],
  BL: ['Code39'],
  BO: ['Aztec'],
  BQ: ['QRCode', 'QRCodeModel1'],
  BR: ['DataBar', 'DataBarExpanded', 'DataBarLimited', 'EAN13', 'EAN8', 'UPCE', 'Code128'],
  BU: ['EAN13'],
  BX: ['DataMatrix'],
};
const IS_2D = /^B[07DFOQX]$/;
const SIZE = { B0: 1, BO: 1, BQ: 2, BR: 2, BX: 1 }; // the parameter with the size of squares or bars. ^BY sets the others.
const QUIET = { bars: 10, squares: 4 }; // how much must stay free beside a barcode, in bars or squares

let reader;
function load() {
  reader ??= loadZxing().catch((err) => {
    reader = undefined; // try again next time
    throw err;
  });
  return reader;
}

const isDark = ({ width, height, data }, x, y) =>
  x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4] < DARK;

/** The box around everything that is dark, or null. The dots at its edges belong to it. */
function boxOf(image) {
  let box = null;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (!isDark(image, x, y)) continue;
      box ??= { left: x, top: y, right: x, bottom: y };
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.bottom = y;
    }
  }
  return box;
}

const grow = ({ left, top, right, bottom }, by) => ({
  left: left - by,
  top: top - by,
  right: right + by,
  bottom: bottom + by,
});

/** How many dots in the box match test(x, y) */
function count({ left, top, right, bottom }, test) {
  let matches = 0;
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) if (test(x, y)) matches++;
  return matches;
}

/** Resolves to the barcodes in an image, such as ["Code128 PACK-42"]. */
async function read(image, formats) {
  const readBarcodes = await load();
  const found = await readBarcodes(image, { formats, tryInvert: false });
  return found.map(({ format, text }) => `${format} ${text}`);
}

/** A part of an image, larger. There is white around the image. */
function enlarge(image, { left, top, right, bottom }) {
  const [width, height] = [(right - left + 1) * SCALE, (bottom - top + 1) * SCALE];
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isDark(image, left + Math.floor(x / SCALE), top + Math.floor(y / SCALE))) continue;
      const i = (y * width + x) * 4;
      data.fill(0, i, i + 3);
    }
  }
  return { data, width, height };
}

/** Why a scanner cannot read a barcode that it could read alone. free is how many dots it needs beside it. */
function describe(alone, label, box, free) {
  const isBar = (x, y) => isDark(alone, x, y);
  const isWhiteBar = (x, y) => isBar(x, y) && !isDark(label, x, y);
  if (count(box, isWhiteBar) > count(box, isBar) / 2) return 'It is white on black, which many scanners cannot read';
  return count(box, (x, y) => isBar(x, y) !== isDark(label, x, y))
    ? 'A scanner cannot read it, because something is printed over it'
    : `A scanner cannot read it, because something is too close. Leave ${free} dots free beside it`;
}

/** The barcodes among the fields that the reader knows: { field, code, size }, with the size of its bars in dots */
function findBarcodes(fields) {
  let width = DEFAULT_SIZE;
  const barcodes = [];
  for (const field of fields) {
    for (const { code, parameters } of field.tokens) if (code === 'BY') width = parseInt(parameters, 10) || width;
    const { code, parameters } = field.tokens.findLast((token) => /^B[^Y]$/.test(token.code)) ?? {};
    if (!FORMATS[code]) continue;
    if (code === 'BX' && parameters.split(',')[2]?.trim() !== '200') continue; // old, and reported anyway
    const size = SIZE[code] ? parseInt(parameters.split(',')[SIZE[code]], 10) || null : width;
    barcodes.push({ field, code, size: code === 'BD' ? null : size }); // MaxiCode has one size
  }
  return barcodes;
}

/**
 * Finds the barcodes that a scanner cannot read.
 * - fields: all fields of the label
 * - visible: those that are printed
 * - canScan: whether one of these should be read
 * - draw: resolves to a PNG with some of the fields
 * - report: is called with the field, the severity and the message
 */
async function scanBarcodes({ fields, visible, canScan, draw, dpmm, report }) {
  const barcodes = findBarcodes(fields).filter(({ field }) => visible.includes(field) && canScan(field));
  if (!barcodes.length) return;
  const reportThin = (field, code, size) => {
    if (!size || size / dpmm >= THIN) return;
    const parts = IS_2D.test(code) ? 'squares' : 'thinnest bars';
    report(field, 'info', `Its ${parts} are ${(size / dpmm).toFixed(2)} mm wide. Not every scanner can read that`);
  };
  const label = PNG.sync.read(await draw(visible));
  // Nearly always all of them can be read at once, which is much faster
  const formats = [...new Set(barcodes.flatMap(({ code }) => FORMATS[code]))];
  const areAllRead =
    (await read({ ...label, data: new Uint8ClampedArray(label.data) }, formats)).length === barcodes.length;

  for (const { field, code, size } of barcodes.slice(0, MAX_BARCODES)) {
    if (areAllRead) {
      reportThin(field, code, size);
      continue;
    }
    const alone = PNG.sync.read(await draw([field]));
    const box = boxOf(alone);
    if (!box) continue;
    const free = (size ?? DEFAULT_SIZE) * (IS_2D.test(code) ? QUIET.squares : QUIET.bars);
    const around = grow(box, free);
    const expected = await read(enlarge(alone, around), FORMATS[code]);
    if (!expected.length) continue; // it is the reader that cannot, such as a Codabar with one digit
    const found = await read(enlarge(label, around), FORMATS[code]);
    if (found.some((barcode) => expected.includes(barcode))) reportThin(field, code, size);
    else report(field, 'warning', describe(alone, label, box, free));
  }
}

module.exports = { scanBarcodes };
