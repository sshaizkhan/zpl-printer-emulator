/** Reads the barcodes of a label back, to find those that a scanner cannot read. */
const { PNG } = require('pngjs');
const { BARCODES } = require('../fields');
const { FORMATS, enlarge, grow, isDark, read } = require('./reader');

const MAX_BARCODES = 40; // of one label
const THIN = 0.15; // mm. Some scanners need more than this.
const DEFAULT_SIZE = 2; // dots, without ^BY

const IS_2D = /^B[07DFOQX]$/;
const SIZE = { B0: 1, BO: 1, BQ: 2, BR: 2, BX: 1 }; // the parameter with the size of squares or bars. ^BY sets the others.
const QUIET = { bars: 10, squares: 4 }; // how much must stay free beside a barcode, in bars or squares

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

/** How many dots in the box match test(x, y) */
function count({ left, top, right, bottom }, test) {
  let matches = 0;
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) if (test(x, y)) matches++;
  return matches;
}

const formatsOf = (code) => FORMATS[BARCODES[code]];

/** Resolves to the barcodes in an image, such as ["Code128 PACK-42"]. */
const readAll = async (image, formats) => (await read(image, formats)).map(({ format, text }) => `${format} ${text}`);

/** Why a scanner cannot read a barcode that it could read alone, as [id, message]. free is how many dots it needs beside it. */
function describe(alone, label, box, free) {
  const isBar = (x, y) => isDark(alone, x, y);
  const isWhiteBar = (x, y) => isBar(x, y) && !isDark(label, x, y);
  if (count(box, isWhiteBar) > count(box, isBar) / 2)
    return ['barcode_inverted', 'It is white on black, which many scanners cannot read'];
  return count(box, (x, y) => isBar(x, y) !== isDark(label, x, y))
    ? ['barcode_covered', 'A scanner cannot read it, because something is printed over it']
    : [
        'barcode_too_close',
        `A scanner cannot read it, because something is too close. Leave ${free} dots free beside it`,
      ];
}

/** The command that makes a field a barcode, or undefined */
const barcodeOf = (field) => field.tokens.findLast(({ code }) => /^B[^Y]$/.test(code));

/** Whether the reader knows the barcode of this command. An old Data Matrix is reported anyway. */
const isSupported = ({ code, parameters }) =>
  !!formatsOf(code) && (code !== 'BX' || parameters.split(',')[2]?.trim() === '200');

/**
 * The barcodes among the fields that the reader knows: { field, code, size }, with the size of its bars in dots. The dots
 * of a token are those in one unit of ^MU.
 */
function findBarcodes(fields) {
  let width = DEFAULT_SIZE;
  const barcodes = [];
  for (const field of fields) {
    for (const { code, parameters, dots } of field.tokens)
      if (code === 'BY') width = Math.round(parseFloat(parameters) * dots) || width;
    const barcode = barcodeOf(field);
    if (!barcode || !isSupported(barcode)) continue;
    const { code, parameters, dots } = barcode;
    const own = SIZE[code] && parseFloat(parameters.split(',')[SIZE[code]]) * (code === 'BX' ? dots : 1); // ^MU counts for ^BX
    const size = SIZE[code] ? Math.round(own) || null : width;
    barcodes.push({ field, code, size: code === 'BD' ? null : size }); // MaxiCode has one size
  }
  return barcodes;
}

/**
 * Finds the barcodes that a scanner cannot read.
 * - fields: all fields of the label
 * - visible: those that are printed
 * - canScan: whether one of these should be read
 * - draw: resolves to a PNG with some of the fields, or null if they cannot be printed
 * - report: is called with the field, the ID, the severity and the message
 * - skip: is called with a field that could not be read, and the reason, see SKIPPED in index.js
 */
async function scanBarcodes({ fields, visible, canScan, draw, dpmm, report, skip }) {
  const printed = new Set(visible);
  const barcodes = findBarcodes(fields).filter(({ field }) => printed.has(field) && canScan(field));
  if (!barcodes.length) return;
  const reportThin = (field, code, size) => {
    if (!size || size / dpmm >= THIN) return;
    const parts = IS_2D.test(code) ? 'squares' : 'thinnest bars';
    report(
      field,
      'barcode_too_thin',
      'info',
      `Its ${parts} are ${(size / dpmm).toFixed(2)} mm wide. Not every scanner can read that`
    );
  };
  const whole = await draw(visible);
  if (!whole) {
    for (const { field } of barcodes) skip(field, 'not_drawn');
    return;
  }
  const label = PNG.sync.read(whole);
  // Nearly always all of them can be read at once, which is much faster
  const formats = [...new Set(barcodes.flatMap(({ code }) => formatsOf(code)))];
  const areAllRead =
    (await readAll({ ...label, data: new Uint8ClampedArray(label.data) }, formats)).length === barcodes.length;

  for (const [i, { field, code, size }] of barcodes.entries()) {
    if (areAllRead) {
      reportThin(field, code, size);
      continue;
    }
    if (i >= MAX_BARCODES) {
      skip(field, 'too_many_barcodes');
      continue;
    }
    const png = await draw([field]);
    const alone = png && PNG.sync.read(png);
    const box = alone && boxOf(alone);
    if (!box) {
      skip(field, 'not_drawn');
      continue;
    }
    const free = (size ?? DEFAULT_SIZE) * (IS_2D.test(code) ? QUIET.squares : QUIET.bars);
    const around = grow(box, free);
    const expected = await readAll(enlarge(alone, around), formatsOf(code));
    if (!expected.length) {
      skip(field, 'reader_failed'); // such as a Codabar with one digit
      continue;
    }
    const found = await readAll(enlarge(label, around), formatsOf(code));
    if (found.some((barcode) => expected.includes(barcode))) reportThin(field, code, size);
    else {
      const [id, message] = describe(alone, label, box, free);
      report(field, id, 'warning', message);
    }
  }
}

module.exports = { barcodeOf, isSupported, scanBarcodes };
