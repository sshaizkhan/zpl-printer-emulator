/** Finds where the fields of a label are printed, and what they cover. */
const { readGray } = require('../gray');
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

/** The label with only some of its fields, and what those before them set for them. Without what would cut them off. */
function only(zpl, isChosen) {
  const isKept = (code, index) => {
    if (/^X[AZ]$/.test(code) || KEEPS.test(code)) return true;
    return isChosen(index) ? !/^(?:PW|LL|PQ)$/.test(code) : SETUP.test(code);
  };
  return groupFields(tokenize(zpl))
    .flatMap((tokens, index) => tokens.filter(({ code }) => isKept(code ?? '', index)))
    .map(({ text }) => text.replace(/[\r\n]+$/, ''))
    .join('');
}

/** The box around all ink of an image, whose edges belong to it, or null. Also finds out whether a dot is ink. */
function findInk(png) {
  const { width, height, dots } = readGray(png);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (dots[row + x] >= DARK) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (top > y) top = y;
      bottom = y;
    }
  }
  if (right < 0) return null;
  const isInk = (x, y) => x >= 0 && y >= 0 && x < width && y < height && dots[y * width + x] < DARK;
  return { box: { left, top, right, bottom }, isInk };
}

/** Draws some fields of a label. drawn keeps what was drawn, for the next call. Resolves to what findInk() returns. */
async function drawOnly(zpl, isChosen, paper, drawn) {
  const own = only(zpl, isChosen);
  if (!drawn.has(own)) {
    await new Promise(setImmediate); // so that others can work meanwhile
    const png = await render(own, paper).catch(() => null);
    drawn.set(own, png && findInk(png));
  }
  return drawn.get(own);
}

/** The larger paper for a label, or null if its fields cannot be drawn one by one. */
function enlarge(zpl, { density, width, height }) {
  const [wide, long] = [width + EXTRA, height + EXTRA];
  if (TOO_HARD.test(zpl) || wide * long > MAX_PIXELS) return null;
  return { density, width: wide / dpi(density), height: long / dpi(density), unit: '1' };
}

/**
 * Draws each field on its own, on larger paper. Resolves to the fields that are printed, with their box and isInk(x, y)
 * of findInk(), or to null if that is not possible.
 */
async function measure(zpl, size, drawn) {
  const paper = enlarge(zpl, size);
  const fields = listFields(zpl);
  if (!paper || fields.length > MAX_FIELDS) return null;
  for (const field of fields) Object.assign(field, await drawOnly(zpl, (index) => index === field.index, paper, drawn));
  return fields.filter(({ box }) => box);
}

/** How many dots of the other fields are in the box around a field, or null if that is not possible. */
async function countCovered(zpl, chosen, size, drawn) {
  const paper = enlarge(zpl, size);
  const field = paper && (await drawOnly(zpl, (index) => index === chosen, paper, drawn));
  const others = field && (await drawOnly(zpl, (index) => index !== chosen, paper, drawn));
  if (!field) return null;
  return others ? countInk(others, field.box) : 0;
}

const grow = ({ left, top, right, bottom }, x, y = x) => ({
  left: left - x,
  top: top - y,
  right: right + x,
  bottom: bottom + y,
});

/** How many dots of a field are in a box. A frame around it has none. */
function countInk({ box, isInk }, { left, top, right, bottom }, max = Infinity) {
  let count = 0;
  for (let y = Math.max(top, box.top); y <= Math.min(bottom, box.bottom); y++)
    for (let x = Math.max(left, box.left); x <= Math.min(right, box.right); x++)
      if (isInk(x, y) && ++count >= max) return count;
  return count;
}

const hasInkIn = (field, box) => countInk(field, box, 1) > 0;

module.exports = { countCovered, grow, hasInkIn, listFields, measure };
