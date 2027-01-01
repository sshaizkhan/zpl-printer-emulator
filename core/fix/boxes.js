/** Finds where the fields of a label are printed, and what they cover. */
const { PNG } = require('pngjs');
const { render } = require('../render');
const { SETUP, groupFields, tokenize } = require('../tokens');
const { dpi } = require('../units');

const EXTRA = 400; // dots of more paper at the right and the bottom, to see how far a field reaches
const MAX_PIXELS = 16e6;
const MAX_FIELDS = 60;
const DARK = 128;
const PRINTS = /^(?:F[DV]|SN|G[BCDEFS])$/;
const KEEPS = /^(?:LT|LS)$/; // they move the other fields too

/** What makes the place of a field hard to tell, or that of its data. Such a label is not changed. */
const TOO_HARD = /\^(?:DF|XF|XG|IM|IL|IS|FN|FM|FT|FR|LR|JM|MU|PM|PO|SN|SF|FC|FE)|[\^~]C[CDT]/i;

/** The fields of a label that print something: [{ index, tokens, find(test) }]. Offsets are those of the ZPL. */
function listFields(zpl) {
  return groupFields(tokenize(zpl))
    .map((tokens, index) => ({ index, tokens, find: (test) => tokens.findLast(({ code }) => test.test(code ?? '')) }))
    .filter(({ tokens }) => tokens.some(({ code, parameters }) => PRINTS.test(code ?? '') && parameters));
}

/** The label with only one of its fields, and what those before it set for it. Without what would cut it off. */
function only(zpl, { index: chosen }) {
  const isKept = (code, index) => {
    if (/^X[AZ]$/.test(code) || KEEPS.test(code)) return true;
    return index === chosen ? !/^(?:PW|LL|PQ)$/.test(code) : index < chosen && SETUP.test(code);
  };
  return groupFields(tokenize(zpl))
    .flatMap((tokens, index) => tokens.filter(({ code }) => isKept(code ?? '', index)))
    .map(({ text }) => text.replace(/[\r\n]+$/, ''))
    .join('');
}

/** The box around all ink of an image, whose edges belong to it, or null. Also finds out whether a dot is ink. */
function findInk(png) {
  const { width, height, data } = PNG.sync.read(png);
  const dots = new Uint32Array(data.buffer, data.byteOffset, width * height); // much faster than the bytes
  const white = 0xffffffff;
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (dots[row + x] === white || data[(row + x) * 4] >= DARK) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (top > y) top = y;
      bottom = y;
    }
  }
  if (right < 0) return null;
  const isInk = (x, y) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4] < DARK;
  return { box: { left, top, right, bottom }, isInk };
}

/**
 * Draws each field on its own, on larger paper. Resolves to the fields that are printed, with their box and isInk(x, y)
 * of findInk(), or to null if that is not possible. drawn keeps what was drawn, for the next call.
 */
async function measure(zpl, { density, width, height }, drawn = new Map()) {
  const [wide, long] = [width + EXTRA, height + EXTRA];
  if (TOO_HARD.test(zpl) || wide * long > MAX_PIXELS) return null;
  const paper = { density, width: wide / dpi(density), height: long / dpi(density), unit: '1' };
  const fields = listFields(zpl);
  if (fields.length > MAX_FIELDS) return null;
  for (const field of fields) {
    const own = only(zpl, field);
    if (!drawn.has(own)) {
      await new Promise(setImmediate); // so that others can work meanwhile
      const png = await render(own, paper).catch(() => null);
      drawn.set(own, png && findInk(png));
    }
    Object.assign(field, drawn.get(own));
  }
  return fields.filter(({ box }) => box);
}

const grow = ({ left, top, right, bottom }, x, y = x) => ({
  left: left - x,
  top: top - y,
  right: right + x,
  bottom: bottom + y,
});

/** Whether a field prints something in a box. A frame around it does not. */
function hasInkIn({ box, isInk }, { left, top, right, bottom }) {
  for (let y = Math.max(top, box.top); y <= Math.min(bottom, box.bottom); y++)
    for (let x = Math.max(left, box.left); x <= Math.min(right, box.right); x++) if (isInk(x, y)) return true;
  return false;
}

module.exports = { grow, hasInkIn, listFields, measure };
