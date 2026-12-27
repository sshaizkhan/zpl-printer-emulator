/**
 * Renders the fields of a label on larger paper, to find those that cannot be rendered, that do not
 * fit on the label, whose text does not fit in its block, or whose barcode cannot be scanned.
 */
const { PNG } = require('pngjs');
const { dpi, PRINTS_NOTHING, render } = require('../render');
const { scanBarcodes } = require('./scan');
const { groupFields, tokenize } = require('./tokens');

const MARGIN = 200; // dots of extra paper on every side
const COUNTABLE = 150; // more dots than this may reach over the edge of the larger paper
const MAX_RENDERS = 40; // for one label
const MAX_PIXELS = 16e6; // on larger labels, only fields that cannot be rendered are found
const DARK = 128;
const SIDES = ['left', 'top', 'right', 'bottom'];
// Settings for the fields after them. What moves or mirrors the whole label is left out.
const SETUP = /^(?:BY|CF|CI|CW|FE|FW|LH|LR|MU|PA)$/;
const WHOLE_LABEL = /^(?:LL|LS|LT|PM|PO|PQ|PW)$/;

const PLACEHOLDER = /\{[^}]*\}|<[^>]*>/; // of a template, such as {{name}}: its length says nothing about the text

const toDots = { D: () => 1, M: (density) => density, I: (density) => density * 25.4 };
const hasData = ({ code, parameters }) => /^(?:F[DV]|SN)$/.test(code) && parameters !== '';
const position = (token, unit) => token.parameters.split(',').map((value) => (parseFloat(value) || 0) * unit);

const isDark = ({ data }, i) => data[i] < DARK && data[i + 3] >= DARK;

function countDark(png) {
  const image = PNG.sync.read(png);
  let count = 0;
  for (let i = 0; i < image.data.length; i += 4) if (isDark(image, i)) count++;
  return count;
}

/** Why a PDF417 with too much data is not printed. parameters are those of ^B7. */
function describeOmission(parameters) {
  const [, , , columns, rows] = parameters.split(',').map((value) => parseInt(value, 10) || 0);
  const count = (number, name) => number && `${number} ${name}${number > 1 ? 's' : ''}`;
  const size = [count(rows, 'row'), count(columns, 'column')].filter(Boolean).join(' and ');
  return size
    ? `It is not printed: the data does not fit in ${size}. Allow more, or leave them out`
    : 'It is not printed: this is too much data for a PDF417';
}

// How far the ink reaches over each edge of the label, in dots
function overhang(png, { width, height }) {
  const image = PNG.sync.read(png);
  let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (!isDark(image, (y * image.width + x) * 4)) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = y;
    }
  }
  return {
    left: Math.max(MARGIN - left, 0),
    top: Math.max(MARGIN - top, 0),
    right: Math.max(right + 1 - MARGIN - width, 0),
    bottom: Math.max(bottom + 1 - MARGIN - height, 0),
  };
}

function describeOverhang(over) {
  const parts = SIDES.filter((side) => over[side]).map((side) => {
    const dots =
      over[side] > COUNTABLE ? `more than ${COUNTABLE} dots` : `${over[side]} dot${over[side] > 1 ? 's' : ''}`;
    return `${dots} at the ${side}`;
  });
  return `It does not fit on the label. Cut off: ${parts.join(', ')}`;
}

/** Why a field that starts outside the label is not printed, or null. */
function startsOutside(field, { width, height }) {
  const origin = field.tokens.find(({ code }) => /^F[OT]$/.test(code));
  if (!origin || !field.hasContent) return null;
  const [x, y] = position(origin, field.unit).map((value, i) => Math.round(value + field.home[i]));
  // ^FT places the bottom of the field, and a field aligned to the right ends at x
  const isEdge = origin.code === 'FT' || origin.parameters.split(',')[2]?.trim() === '1';
  if (isEdge ? x > width : x >= width) return `It starts at x ${x}, but the label is ${width} dots wide`;
  if (y >= height && origin.code === 'FO') return `It starts at y ${y}, but the label is ${height} dots long`;
  return null;
}

// The lines that a text block may have
const linesOf = ({ parameters }) => Math.max(parseInt(parameters.split(',')[1], 10) || 1, 1);

function withMoreLines(block, count) {
  const values = block.parameters.split(',');
  values[1] = linesOf(block) + count;
  return `^FB${values}`;
}

// The label with only some of its fields, moved to the middle of the larger paper. extraLines are added to
// each text block.
function onLargerPaper(prefix, fields, chosen, density, extraLines = 0) {
  let unit = 1;
  const parts = [prefix, `^XA^LH${MARGIN},${MARGIN}`];
  for (const field of fields) {
    for (const token of field.tokens) {
      if (token.code === 'MU') unit = toDots[token.parameters.trim()[0]?.toUpperCase()]?.(density) ?? unit;
      if (token.code === 'LH') {
        parts.push(
          `^LH${position(token, 1)
            .slice(0, 2)
            .map((value) => value + MARGIN / unit)}`
        );
      } else if (SETUP.test(token.code) || (chosen.has(field) && !WHOLE_LABEL.test(token.code))) {
        parts.push(extraLines && token.code === 'FB' ? withMoreLines(token, extraLines) : token.text);
      }
    }
  }
  return `${parts.join('')}^XZ`;
}

/**
 * Check a label. zpl is what is left after the stored formats and graphics are filled in, and size
 * is that of the paper in dots. Resolves to [{ index, message, severity }], where index tells which field
 * of the label it is about.
 */
async function checkLayout(zpl, { density, width, height }) {
  const start = Math.max(zpl.search(/\^XA/i), 0);
  const prefix = zpl.slice(0, start); // the graphics that it recalls
  const fields = groupFields(tokenize(zpl.slice(start)));
  const dpmm = parseFloat(density);
  const isTooLarge = (width + 2 * MARGIN) * (height + 2 * MARGIN) > MAX_PIXELS;
  const inches = (dots) => (isTooLarge ? 1 : (dots + 2 * MARGIN) / dpi(density));
  const paper = { density, width: inches(width), height: inches(height), unit: '1' };
  const problems = [];
  const report = (field, severity, message) => problems.push({ index: fields.indexOf(field), severity, message });

  let unit = 1;
  let home = [0, 0];
  const visible = [];
  for (const field of fields) {
    for (const token of field.tokens) {
      if (token.code === 'MU') unit = toDots[token.parameters.trim()[0]?.toUpperCase()]?.(dpmm) ?? unit;
      if (token.code === 'LH') home = [...position(token, unit), 0].slice(0, 2);
    }
    Object.assign(field, { unit, home });
    const outside = startsOutside(field, { width, height });
    if (outside) report(field, 'warning', outside);
    else if (field.hasContent && !field.tokens.some(({ code }) => code === 'IL')) visible.push(field); // ^IL fills the label
  }

  let renders = 0;
  let all; // the label with all of its fields
  const draw = async (chosen, extraLines) => {
    if (chosen.length === visible.length && !extraLines && all) return all;
    renders++;
    await new Promise(setImmediate); // so that the printer can answer meanwhile
    const png = await render(onLargerPaper(prefix, fields, new Set(chosen), dpmm, extraLines), paper);
    if (chosen.length === visible.length && !extraLines) all = png;
    return png;
  };
  const findCutOff = async (chosen) => {
    try {
      const png = await draw(chosen);
      const over = isTooLarge ? {} : overhang(png, { width, height });
      return SIDES.some((side) => over[side]) && ['warning', describeOverhang(over)];
    } catch (err) {
      if (err.message === PRINTS_NOTHING) return null;
      const reason = err.message
        .replace(/^Render error: (?:invalid data: )?/, '')
        .replace('unreachable', 'the renderer crashed');
      return ['error', `It cannot be printed: ${reason}`];
    }
  };
  // One more line only makes a difference if there is text left for it
  const findLongText = async (chosen) => {
    const [as, longer] = [await draw(chosen), await draw(chosen, 1)].map(countDark);
    if (as === longer) return null;
    const lines = linesOf(chosen[0].tokens.find(({ code }) => code === 'FB'));
    const room = lines === 1 ? 'the one line' : `the ${lines} lines`;
    return ['warning', `The text does not fit in ${room} of ^FB, so printers print the rest over the last line`];
  };

  // Most labels have no problem, so all fields are tried at once, and then ever smaller parts of them
  const search = async (chosen, find) => {
    if (!chosen.length || renders >= MAX_RENDERS) return;
    const found = await find(chosen);
    if (!found) return;
    if (chosen.length === 1) {
      report(chosen[0], ...found);
      return;
    }
    const half = Math.ceil(chosen.length / 2);
    await search(chosen.slice(0, half), find);
    await search(chosen.slice(half), find);
  };
  await search(visible, findCutOff);

  // Printers leave out a PDF417 that is too small for its data, and print the rest of the label
  for (const field of visible) {
    const barcode = field.tokens.find(({ code }) => code === 'B7');
    if (!barcode || !field.tokens.some(hasData) || renders >= MAX_RENDERS) continue;
    try {
      await draw([field]);
    } catch (err) {
      if (err.message === PRINTS_NOTHING) report(field, 'error', describeOmission(barcode.parameters));
    }
  }

  const isBlock = ({ tokens }) =>
    tokens.some(({ code, parameters }) => code === 'FB' && parseFloat(parameters) > 0) &&
    !tokens.some(({ code, text }) => /^(?:B[^Y]|TB)$/.test(code) || (code === 'FD' && PLACEHOLDER.test(text)));
  const isBroken = (field) => problems.some(({ index, severity }) => severity === 'error' && fields[index] === field);
  if (!isTooLarge) {
    await search(
      visible.filter((field) => isBlock(field) && !isBroken(field)),
      findLongText
    );
    const hasProblem = (field) => problems.some(({ index }) => fields[index] === field);
    const isTemplate = ({ tokens }) => tokens.some((token) => hasData(token) && PLACEHOLDER.test(token.parameters));
    const canScan = (field) => field.tokens.some(hasData) && !hasProblem(field) && !isTemplate(field);
    await scanBarcodes({ fields, visible: visible.filter((field) => !isBroken(field)), canScan, draw, dpmm, report });
  }
  return { problems, fieldCount: fields.length };
}

module.exports = { checkLayout };
