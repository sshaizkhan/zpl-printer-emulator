/** Reads the barcodes in the image of a label with ZXing. */
const { PNG } = require('pngjs');
const { loadZxing } = require('../zxing');

const DARK = 128;
const SCALE = 2; // bars of only one dot are too thin for the reader
const MAX_ENLARGED = 5e6; // dots
const QUIET = 20; // dots that must be free beside a barcode, for bars of 2 dots

// What the reader calls each kind of barcode. It does not know those that are missing here.
const FORMATS = {
  aztec: ['Aztec'],
  codabar: ['Codabar'],
  code39: ['Code39Std'], // not as extended Code 39 or PZN, which few scanners are set to
  code93: ['Code93'],
  code128: ['Code128'],
  datamatrix: ['DataMatrix'],
  ean8: ['EAN8'],
  ean13: ['EAN13'],
  gs1databar: ['DataBar', 'DataBarExpanded', 'DataBarLimited', 'EAN13', 'EAN8', 'UPCE', 'Code128'],
  interleaved2of5: ['ITF'],
  logmars: ['Code39Std'],
  maxicode: ['MaxiCode'],
  micropdf417: ['MicroPDF417'],
  pdf417: ['PDF417'],
  qrcode: ['QRCode', 'QRCodeModel1'],
  upca: ['EAN13'],
  upce: ['UPCE'],
};
const ALL_FORMATS = [...new Set(Object.values(FORMATS).flat())];
const HAS_ROWS = /^(?:aztec|datamatrix|gs1databar|maxicode|micropdf417|pdf417|qrcode)$/; // the others only have long bars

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

/** Resolves to what the reader finds in an image. An image that it cannot handle is an error, not one without barcodes. */
async function read(image, formats) {
  const readBarcodes = await load();
  const fail = (reason) => {
    throw new Error(`The barcode reader failed: ${reason || 'unknown reason'}`);
  };
  const found = await readBarcodes(image, { formats, tryInvert: false }).catch((err) => fail(err?.message));
  const failed = found.find(({ isValid }) => !isValid);
  return failed ? fail(failed.error) : found;
}

const grow = ({ left, top, right, bottom }, by) => ({
  left: left - by,
  top: top - by,
  right: right + by,
  bottom: bottom + by,
});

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

/** The kind of a barcode that was read, with the names of fields() */
function typeOf(format) {
  if (format.startsWith('DataBar')) return 'gs1databar';
  if (format.startsWith('QRCode')) return 'qrcode';
  if (format.startsWith('Code39')) return 'code39';
  return Object.keys(FORMATS).find((type) => FORMATS[type][0] === format) ?? format.toLowerCase();
}

function boxAround(corners, scale) {
  const [xs, ys] = ['x', 'y'].map((axis) => corners.map((corner) => Math.floor(corner[axis] / scale)));
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/** A text of bytes as UTF-8, or null if it is not. */
function readUtf8(text) {
  const bytes = Buffer.from(text, 'latin1');
  const read = bytes.toString();
  return bytes.toString('latin1') === text && !read.includes('\ufffd') ? read : null;
}

// box is all of the barcode, and touches is a part that all of its bars and squares touch. They are not the same because
// the reader takes two equal barcodes for one when one is close below the other.
function toBarcode({ format, text, contentType, position }, scale) {
  const type = typeOf(format);
  const { topLeft, topRight } = position;
  const box = boxAround(Object.values(position), scale);
  let data = text;
  if (type === 'upce') data = text.slice(1); // the reader adds a 0 to the UPC-A number
  // The reader takes the bytes of a Code 128 for Latin-1
  if (type === 'code128') data = readUtf8(text) ?? text;
  // The reader writes control characters as symbols, such as U+241D for a group separator
  if (contentType === 'ISO15434') {
    data = text.replace(/[\u2400-\u241f]/g, (symbol) => String.fromCharCode(symbol.charCodeAt() - 0x2400));
  }
  return { type, data, box, touches: HAS_ROWS.test(type) ? box : boxAround([topLeft, topRight], scale) };
}

const overlap = (a, b) => a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;

/** Makes a barcode white, with everything that is connected to it. */
function erase(image, { touches: { left, top, right, bottom } }) {
  const next = [];
  const visit = (x, y) => {
    if (!isDark(image, x, y)) return;
    image.data.fill(255, (y * image.width + x) * 4, (y * image.width + x) * 4 + 3);
    next.push([x, y]);
  };
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) visit(x, y);
  while (next.length) {
    const [x, y] = next.pop();
    for (let v = y - 1; v <= y + 1; v++) for (let u = x - 1; u <= x + 1; u++) visit(u, v);
  }
}

// How well the data that was read fits that of a field, best first. The printer can add or replace a check digit.
const FITS = [
  (read, sent) => read === sent,
  (read, sent) => read.includes(sent),
  (read, sent) => read.includes(sent.slice(0, -1)),
  () => true,
];
const withoutSeparators = (data) => data.replace(/[()\x1d]/g, '');

/** Finds the barcode of each field: a Map without the fields that were not read. Each barcode belongs to one field. */
function assign(fields, barcodes) {
  const found = new Map();
  const free = new Set(barcodes);
  for (const fits of FITS) {
    for (const field of fields) {
      if (found.has(field)) continue;
      const types = (FORMATS[field.type] ?? []).map(typeOf);
      const barcode = [...free].find(
        ({ type, data }) => types.includes(type) && fits(withoutSeparators(data), withoutSeparators(field.data))
      );
      if (!barcode) continue;
      found.set(field, barcode);
      free.delete(barcode);
    }
  }
  return found;
}

// The same bars can have two names. The field tells which one is meant.
function nameLike({ type }, barcode) {
  if (type === 'logmars') barcode.type = type;
  if (type === 'upca' && barcode.data[0] === '0') Object.assign(barcode, { type, data: barcode.data.slice(1) });
}

/**
 * Reads all barcodes in the PNG of a label. fields are those of its ZPL, see fields(). Resolves to:
 * - barcodes: [{ type, data, x, y }] as they were read, from top to bottom. x and y are about its left upper corner, in dots
 * - unread: [{ type, data, reason }] for the barcodes of the ZPL that were not read. reason is "unsupported" when
 *   the reader does not know this kind, or "unreadable"
 */
async function readLabel(png, fields) {
  const label = PNG.sync.read(png);
  const { width, height } = label;
  const copy = () => ({ width, height, data: new Uint8ClampedArray(label.data) });
  const wanted = fields.filter(({ type }) => type !== 'text');
  const findMissing = () => {
    const found = assign(wanted, barcodes);
    return wanted.filter((field) => FORMATS[field.type] && !found.has(field));
  };

  const barcodes = (await read(copy(), ALL_FORMATS)).map((found) => toBarcode(found, 1));
  // It misses very small barcodes, some in different directions, and equal ones that are close together. It can find
  // them when the others are gone, but they only count if it can also read them where they are.
  const isReadable = async ({ type, data, box }) => {
    const found = await read(enlarge(label, grow(box, QUIET)), FORMATS[type]);
    return found.some((barcode) => toBarcode(barcode, 1).data === data);
  };
  const others = copy();
  const whole = { left: 0, top: 0, right: width - 1, bottom: height - 1 };
  const isLarge = width * height > MAX_ENLARGED;
  let latest = barcodes;
  for (let missing = findMissing(); missing.length; missing = findMissing()) {
    for (const barcode of latest) erase(others, barcode);
    const formats = [...new Set(missing.flatMap(({ type }) => FORMATS[type]))];
    const found = await read(isLarge ? others : enlarge(others, whole), formats);
    latest = [];
    for (const barcode of found.map((one) => toBarcode(one, isLarge ? 1 : SCALE))) {
      const isRest = ({ type, data, touches }) =>
        type === barcode.type && data === barcode.data && overlap(touches, barcode.box);
      if (!barcodes.some(isRest) && (await isReadable(barcode))) latest.push(barcode);
    }
    if (!latest.length) break;
    barcodes.push(...latest);
  }

  const found = assign(wanted, barcodes);
  for (const [field, barcode] of found) nameLike(field, barcode);
  return {
    barcodes: barcodes
      .map(({ type, data, box }) => ({ type, data, x: box.left, y: box.top }))
      .sort((a, b) => a.y - b.y || a.x - b.x),
    unread: wanted
      .filter((field) => !found.has(field))
      .map(({ type, data }) => ({ type, data, reason: FORMATS[type] ? 'unreadable' : 'unsupported' })),
  };
}

module.exports = { FORMATS, boxAround, enlarge, grow, isDark, overlap, read, readLabel };
