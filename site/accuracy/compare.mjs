import { createRequire } from 'node:module';

const require = createRequire(new URL('../../core/index.js', import.meta.url));
const { PNG } = require('pngjs');
const { fields, readLabel } = require('.');

export const NEAR = 2; // dots, a quarter of a millimetre at 203 dpi
const BLOCK = 16; // dots, about the size of a letter below a barcode
const VISIBLE = 22; // percent of a block. Below it, letters only have slightly other shapes.
export const SMALL = 8; // dots, a millimetre

/** Where an image is black, on a canvas that is large enough for both images */
function readDots(png, width, height) {
  const dots = new Uint8Array(width * height);
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) dots[y * width + x] = png.data[(y * png.width + x) * 4] < 128 ? 1 : 0;
  return dots;
}

function edges(dots, width) {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  dots.forEach((isBlack, i) => {
    if (!isBlack) return;
    const [x, y] = [i % width, Math.floor(i / width)];
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  });
  return box;
}

/** The dots, and all that are at most NEAR away from one */
function grow(dots, width, height) {
  const grown = new Uint8Array(dots.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!dots[y * width + x]) continue;
      for (let v = Math.max(0, y - NEAR); v <= Math.min(height - 1, y + NEAR); v++)
        grown.fill(1, v * width + Math.max(0, x - NEAR), v * width + Math.min(width - 1, x + NEAR) + 1);
    }
  return grown;
}

/**
 * Compares how two labels look. This says nothing about the data of their barcodes, see compareBarcodes().
 * - result: 'same', 'small' for differences of at most a millimetre, or 'different'
 * - offset: how far the edges of what is printed are apart, in dots
 * - overlay: both labels as one image. COLORS tells which dots are only on one of them
 * - different: how many black dots have no black dot of the other label near them, in the BLOCK x BLOCK dots with
 *   the most of them, as a percentage. A missing letter counts this way, but not that all letters are a bit thinner
 */
export function compare(image, reference) {
  const [ours, theirs] = [image, reference].map((data) => PNG.sync.read(data));
  const width = Math.max(ours.width, theirs.width);
  const height = Math.max(ours.height, theirs.height);
  const [a, b] = [ours, theirs].map((png) => readDots(png, width, height));
  const [nearA, nearB] = [a, b].map((dots) => grow(dots, width, height));

  const blocks = new Map();
  for (let i = 0; i < a.length; i++) {
    if (!((a[i] && !nearB[i]) || (b[i] && !nearA[i]))) continue;
    const block = `${Math.floor((i % width) / BLOCK)},${Math.floor(i / width / BLOCK)}`;
    blocks.set(block, (blocks.get(block) ?? 0) + 1);
  }
  const [boxA, boxB] = [a, b].map((dots) => edges(dots, width));
  const offset = Math.max(...Object.keys(boxA).map((side) => Math.abs(boxA[side] - boxB[side])));
  const different = (100 * Math.max(0, ...blocks.values())) / BLOCK ** 2;
  return { result: judge(offset, different), offset, different, overlay: drawOverlay(a, b, width, height) };
}

function judge(offset, different) {
  if (!(offset <= SMALL)) return 'different';
  return offset <= NEAR && different <= VISIBLE ? 'same' : 'small';
}

const COLORS = { both: [150, 155, 163], ours: [76, 95, 208], theirs: [217, 95, 2], none: [255, 255, 255] };

function drawOverlay(ours, theirs, width, height) {
  const png = new PNG({ width, height, colorType: 2 });
  for (let i = 0; i < ours.length; i++) {
    const [r, g, b] = COLORS[ours[i] ? (theirs[i] ? 'both' : 'ours') : theirs[i] ? 'theirs' : 'none'];
    png.data.set([r, g, b, 255], i * 4);
  }
  return PNG.sync.write(png, { colorType: 2 });
}

/** What is in a and not in b. Something that is twice in a and once in b is there once. */
function without(a, b) {
  const rest = b.map(String);
  return a.filter((item) => {
    const index = rest.indexOf(String(item));
    if (index >= 0) rest.splice(index, 1);
    return index < 0;
  });
}

/**
 * Compares what a barcode reader finds on two labels with the same ZPL. ours and theirs are lists of [type, data].
 * result is:
 * - 'equal': it reads all barcodes, and they have the same types and data
 * - 'other': the types or data differ
 * - 'missing': one label has fewer of them than the other
 * - 'unreadable': what it reads is the same, but there is a barcode in the ZPL that it finds on neither of them
 * - 'unsupported': the same, but it does not know that kind of barcode
 * - null: there are no barcodes
 */
export async function compareBarcodes(image, reference, zpl) {
  const labels = await Promise.all([image, reference].map((png) => readLabel(png, fields(zpl))));
  const [ours, theirs] = labels.map(({ barcodes }) => barcodes.map(({ type, data }) => [type, data]));
  const [onlyOurs, onlyTheirs] = [without(ours, theirs), without(theirs, ours)];
  const reasons = labels.flatMap(({ unread }) => unread.map(({ reason }) => reason));

  let result = ours.length ? 'equal' : null;
  if (onlyOurs.length && onlyTheirs.length) result = 'other';
  else if (onlyOurs.length || onlyTheirs.length) result = 'missing';
  else if (reasons.length) result = reasons.includes('unreadable') ? 'unreadable' : 'unsupported';
  return { result, ours, theirs };
}
