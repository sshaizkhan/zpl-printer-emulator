/** The barcodes of a layout: the command of each kind, and how large it is. */
const { FORMATS, enlarge, grow, read } = require('../check/reader');
const { readGray } = require('../gray');
const { checkDigit } = require('../retail-digits');
const { render } = require('../render');
const { escapeData } = require('./text');

const QR_SHIFT = 10; // dots that ^BQ is printed below its ^FO, which is the height that ^BY has then
const PROBE = { module: 2, x: 200, y: 100, bars: 100 };
// The time to draw one grows with its paper, and nearly all barcodes fit on the small one
const PAPERS = [
  { width: '4', height: '1.5', unit: '1', density: '8' },
  { width: '15', height: '3', unit: '1', density: '8' },
];
const EDGE = 40; // dots. No space in a barcode is as wide, so one that is cut off has ink there

/** AIs whose length is fixed, so that no separator has to follow: by their first two digits */
const FIXED = /^(?:0[0-4]|1[1-9]|20|3[1-6]|41)/;

/** The number with its check digit, which can be missing. Throws if it is wrong. length is without it. */
function completeNumber(data, length, name) {
  const digits = data.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits) || (digits.length !== length && digits.length !== length + 1)) {
    throw new Error(`${name} needs ${length + 1} digits, or ${length} without the check digit, not ${data}`);
  }
  const right = digits.slice(0, length) + checkDigit(digits.slice(0, length));
  if (digits.length > length && digits !== right) {
    throw new Error(`the check digit of ${digits} is wrong. ${right} would be right`);
  }
  return right;
}

/** (01)09501234567891(10)A1 as ^BC needs it: FNC1 at the start, and after each part without a fixed length */
function readGs1(data) {
  const parts = Array.from(data.matchAll(/\((\d{2,4})\)([^(]+)/g), ([, ai, value]) => [ai, value.trim()]);
  if (!parts.length || parts.map(([ai, value]) => `(${ai})${value}`).join('') !== data.replace(/\s+(?=\(|$)/g, '')) {
    throw new Error(`gs1-128 needs its identifiers in brackets, such as (01)09501234567891(10)A1, not ${data}`);
  }
  return parts;
}

const yes = (isBare) => (isBare ? 'N' : 'Y');
const linear = (command, read = (data) => data) => ({ command, read });

/**
 * command(height, letter for the readable line, size of a module) is the ZPL before ^FD. isSquare: for those that have
 * squares in place of bars. quiet: the empty modules around it.
 */
const KINDS = {
  code128: {
    ...linear((h, line) => `^BCN,${h},${line},N,N,A`),
    encode: (data) => escapeData(data),
  },
  'gs1-128': {
    ...linear((h, line) => `^BCN,${h},${line},N,N,D`, readGs1),
    encode: (parts) =>
      escapeData(
        parts.map(([ai, value], i) => `(${ai})${value}${FIXED.test(ai) || i === parts.length - 1 ? '' : '>8'}`).join('')
      ),
  },
  code39: linear(
    (h, line) => `^B3N,N,${h},${line},N`,
    (data) => data.toUpperCase().replace(/^\*(.*)\*$/, '$1')
  ),
  code93: linear((h, line) => `^BAN,${h},${line},N,N`),
  ean13: linear(
    (h, line) => `^BEN,${h},${line},N`,
    (data) => completeNumber(data, 12, 'ean13').slice(0, 12)
  ),
  ean8: linear(
    (h, line) => `^B8N,${h},${line},N`,
    (data) => completeNumber(data, 7, 'ean8').slice(0, 7)
  ),
  upca: linear(
    (h, line) => `^BUN,${h},${line},N,Y`,
    (data) => completeNumber(data, 11, 'upca').slice(0, 11)
  ),
  itf14: linear(
    (h, line) => `^B2N,${h},${line},N,N`,
    (data) => completeNumber(data, 13, 'itf14')
  ),
  itf: linear(
    (h, line) => `^B2N,${h},${line},N,N`,
    (data) => {
      if (/^(?:\d\d)+$/.test(data)) return data;
      throw new Error(`itf needs an even number of digits, not ${data}`);
    }
  ),
  qr: {
    command: (h, line, m) => `^BQN,2,${m}`,
    read: (data) => data,
    isSquare: true,
    quiet: 4,
    prefix: 'MA,',
    most: 10,
  },
  datamatrix: { command: (h, line, m) => `^BXN,${m},200`, read: (data) => data, isSquare: true, quiet: 2 },
  aztec: { command: (h, line, m) => `^B0N,${m},N,0`, read: (data) => data, isSquare: true, quiet: 2, most: 10 },
  pdf417: {
    command: (h, line, m) => `^B7N,${3 * m},2,5`,
    read: (data) => data,
    encode: (data) => escapeData(data.replaceAll('\\', '\\\\')), // ^B7 takes one alone for the start of a code
    isSquare: true,
    quiet: 2,
    usesModule: true,
  },
};

function readBarcode(kind, data, { isBare = false } = {}) {
  if (!data.trim()) throw new Error(`the ${kind} has no data`);
  return { kind, data: KINDS[kind].read(data), isBare };
}

/**
 * The field of a barcode with its ink at x and y. bars: the height of the bars, module: the width of the thinnest. turn: the
 * width of the paper, for a label that is printed sideways.
 */
function writeBarcode({ kind, data, isBare }, { x, y, module, bars = 10, turn }, size = { left: 0, top: 0 }) {
  const { command, encode = escapeData, prefix = '', isSquare, usesModule } = KINDS[kind];
  const width = isSquare && !usesModule ? 2 : module;
  const top = kind === 'qr' ? QR_SHIFT : size.top;
  const start = Math.round(x - size.left * module);
  const depth = isSquare ? size.below * module : bars;
  // ^BQ cannot be turned, and a square one can be read from each side
  const at = turn
    ? `^FO${Math.round(turn - y - depth)},${start - (kind === 'qr' ? QR_SHIFT : 0)}`
    : `^FO${start},${Math.round(y - top)}`;
  const { hex, text } = encode(data);
  const upright = command(bars, yes(isBare), module);
  const turned = turn && kind !== 'qr' ? upright.replace(/^(\^B.)N/, '$1R') : upright;
  return `${at}^BY${width},3,${isSquare ? QR_SHIFT : bars}${turned}${hex}^FD${prefix}${text}^FS`;
}

const READ_AS = { 'gs1-128': 'code128', itf: 'interleaved2of5', itf14: 'interleaved2of5', qr: 'qrcode' }; // in FORMATS

/** What a scanner has to read. Of numbers with a check digit, it reads that too. */
const payloadOf = ({ kind, data }) => (kind === 'gs1-128' ? data.map((part) => part.join('')).join('') : data);

/**
 * Throws if the drawn barcode has other data than it was given, because whoever scans it cannot notice that. box is where
 * its ink is. Whether it can be read on the label is checked later.
 */
async function checkPayload(barcode, { width, dots }, box) {
  const size = { width: box.right - box.left + 1, height: box.bottom - box.top + 1 };
  const data = new Uint8ClampedArray(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++)
    for (let x = 0; x < size.width; x++) data[(y * size.width + x) * 4] = dots[(box.top + y) * width + box.left + x];
  const whole = { left: 0, top: 0, right: size.width - 1, bottom: size.height - 1 };
  const image = enlarge({ ...size, data }, grow(whole, 10 * PROBE.module));
  const [found] = await read(image, FORMATS[READ_AS[barcode.kind] ?? barcode.kind]);
  if (!found) return;
  const scanned = Buffer.from(found.bytes)
    .toString()
    .replaceAll('\x1d', barcode.kind === 'gs1-128' ? '' : '\x1d');
  const payload = payloadOf(barcode);
  if (/^(?:ean|upc)/.test(barcode.kind) ? scanned.includes(payload) : scanned === payload) return;
  throw new Error(`a ${barcode.kind} with the data ${payload} would be read as ${scanned}`);
}

const sizes = new Map();

/** The box around all ink of an image, or null */
function findInk({ width, height, dots }) {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (dots[i] >= 128) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  return right < 0 ? null : { left, top, right, bottom };
}

/** Draws a barcode on the smallest paper that has room for it. Resolves to { image, box }, where box is null without any ink. */
async function drawAlone(barcode) {
  const zpl = `^XA^CI28${writeBarcode(barcode, PROBE)}^XZ`;
  const [small, large] = PAPERS;
  const draw = async (paper) => {
    const image = readGray(await render(zpl, paper));
    return { image, box: findInk(image) };
  };
  const drawn = await draw(small).catch(() => null); // the large one tells why
  const { image, box } = drawn ?? {};
  const isWhole = box && box.right < image.width - EDGE && box.bottom < image.height - EDGE;
  return isWhole ? drawn : draw(large);
}

/**
 * Draws a barcode alone, to check its data and to find out how large its ink is, in modules: { width, below, left, top }.
 * below is the readable line, for squares all of its height. left is how far it starts before its position.
 */
async function measureBarcode(barcode) {
  const key = JSON.stringify(barcode);
  if (sizes.has(key)) return sizes.get(key);
  const { image, box } = await drawAlone(barcode);
  if (!box || box.right === image.width - 1) {
    throw new Error(`a ${barcode.kind} cannot have the data ${payloadOf(barcode)}`);
  }
  await checkPayload(barcode, image, box);
  const { module, x, bars } = PROBE;
  const { isSquare } = KINDS[barcode.kind];
  const measured = {
    width: (box.right - box.left + 1) / module,
    below: (box.bottom - box.top + 1 - (isSquare ? 0 : bars)) / module,
    left: (box.left - x) / module,
    top: 0,
  };
  if (sizes.size > 500) sizes.clear();
  sizes.set(key, measured);
  return measured;
}

module.exports = { KINDS, measureBarcode, readBarcode, writeBarcode };
