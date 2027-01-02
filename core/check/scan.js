/** Reads the barcodes of a label back, to find those that a scanner cannot read. */
const { PNG } = require('pngjs');
const { BARCODES } = require('../fields');
const { FORMATS, boxAround, enlarge, grow, isDark, overlap, read } = require('./reader');

const MAX_BARCODES = 40; // of one label
const THIN = 0.15; // mm. Some scanners need more than this.
const DEFAULT_SIZE = 2; // dots, without ^BY

const IS_2D = /^B[07DFOQX]$/;
const SIZE = { B0: 1, BO: 1, BQ: 2, BR: 2, BX: 1 }; // the parameter with the size of squares or bars. ^BY sets the others.
const IS_IMAGE = /^(?:GF|XG|IM|IL)$/;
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

/** The part of an image in a box. The dots at its edges belong to it. */
function crop(image, { left, top, right, bottom }) {
  const [width, height] = [right - left + 1, bottom - top + 1];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((top + y) * image.width + left) * 4;
    data.set(image.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { data, width, height };
}

const clip = (box, { left, top, right, bottom }) => ({
  left: Math.max(box.left, left),
  top: Math.max(box.top, top),
  right: Math.min(box.right, right),
  bottom: Math.min(box.bottom, bottom),
});

const dataOf = ({ field }) => field.tokens.findLast(({ code }) => /^(?:F[DV]|SN)$/.test(code))?.parameters;
const isSame = (one, other) => one.format === other.format && one.text === other.text;

/**
 * Whether the barcodes that were found on a label are those of its fields. Their number is not enough: a barcode can be
 * read twice if something covers a part of it, and an image can have one too. Then as many fields need the same data, and
 * findAlone() has to find the same where only the barcodes are printed.
 */
async function areAll(found, barcodes, hasImages, findAlone) {
  if (found.length !== barcodes.length) return false;
  const repeated = found.filter((one, i) => found.findIndex((other) => isSame(one, other)) !== i);
  if (!hasImages && !repeated.length) return true;
  const isEqual = (one, other) => one.code === other.code && dataOf(one) === dataOf(other);
  const hasFields = (one) => {
    const count = found.filter((other) => isSame(one, other)).length;
    const own = barcodes.filter(({ code }) => formatsOf(code).includes(one.format));
    return own.some((barcode) => own.filter((other) => isEqual(barcode, other)).length === count);
  };
  if (!repeated.every(hasFields)) return false;
  const expected = await findAlone();
  const free = new Set(found);
  const boxOfFound = ({ position }) => boxAround(Object.values(position), 1);
  const take = (one) => {
    const match = [...free].find((other) => isSame(one, other) && overlap(boxOfFound(one), boxOfFound(other)));
    return free.delete(match);
  };
  return expected.length === barcodes.length && expected.every(take);
}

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
 * - paper: the box of the label in this PNG, if there is more around it. Nothing outside counts as free
 * - report: is called with the field, the ID, the severity and the message
 * - skip: is called with a field that could not be read, and the reason, see SKIPPED in index.js
 */
async function scanBarcodes({ fields, visible, canScan, draw, paper, dpmm, report, skip }) {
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
  const edges = paper ?? { left: 0, top: 0, right: label.width - 1, bottom: label.height - 1 };
  const find = (image) => read(crop(image, edges), formats);
  const hasImages = visible.some(({ tokens }) => tokens.some((token) => IS_IMAGE.test(token.code)));
  const areAllRead = await areAll(await find(label), barcodes, hasImages, async () => {
    const png = await draw(barcodes.map(({ field }) => field));
    return png ? find(PNG.sync.read(png)) : [];
  });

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
    const isReadIn = async (part) =>
      (await readAll(enlarge(label, part), formatsOf(code))).some((barcode) => expected.includes(barcode));
    // Close around a barcode, the reader takes less free space than elsewhere, so the other sides get more
    const isInside = ['left', 'top', 'right', 'bottom'].every((side) => clip(around, edges)[side] === around[side]);
    if (await isReadIn(isInside ? around : clip(grow(box, 2 * free), edges))) reportThin(field, code, size);
    else if (!isInside && (await isReadIn(around))) {
      const message = `A scanner cannot read it, because it is too close to the edge of the label. Leave ${free} dots free beside it`;
      report(field, 'barcode_near_edge', 'warning', message);
    } else {
      const [id, message] = describe(alone, label, box, free);
      report(field, id, 'warning', message);
    }
  }
}

module.exports = { barcodeOf, isSupported, scanBarcodes };
