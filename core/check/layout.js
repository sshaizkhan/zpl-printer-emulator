/**
 * Renders the fields of a label on larger paper, to find those that cannot be rendered, that do not
 * fit on the label, whose text does not fit in its block, or whose barcode cannot be scanned.
 */
const { readGray } = require('../gray');
const { MAX_TOP } = require('../label-defaults');
const { halve, isDoubled } = require('../low-density');
const { PRINTS_NOTHING, completePositions, render } = require('../render');
const { DOTS, dpi, followUnit } = require('../units');
const { SETUP, originOfParts } = require('../tokens');
const { barcodeOf, isSupported, scanBarcodes } = require('./scan');
const { groupFields, tokenize } = require('./tokens');

const MARGIN = 200; // dots of extra paper on every side
const COUNTABLE = 150; // more dots than this may reach over the edge of the larger paper
const MAX_RENDERS = 40; // for one label
const MAX_PIXELS = 16e6; // on larger labels, only fields that cannot be rendered are found
const DARK = 128;
const SIDES = ['left', 'top', 'right', 'bottom'];
const WHOLE_LABEL = /^(?:LL|PM|PO|PQ|PW)$/; // what moves or mirrors all of it is left out
const SHIFT = /^L[ST]$/; // moves all of it too, wherever it stands

const SOLID = 10; // dots. Nothing disappears on a thinner line
const HIDDEN = 0.8; // how much of a text, so that it cannot be read
const THICKNESS = { GB: 2, GC: 1, GD: 2, GE: 2 }; // the parameter with the thickness of a line

const PLACEHOLDER = /\{[^}]*\}|<[^>]*>/; // of a template, such as {{name}}: its length says nothing about the text

const hasData = ({ code, parameters }) => /^(?:F[DV]|SN)$/.test(code) && parameters !== '';
const isTemplate = ({ tokens }) => tokens.some((token) => hasData(token) && PLACEHOLDER.test(token.parameters));
const numbersOf = ({ parameters }) => parameters.split(',').map((value) => parseFloat(value) || 0);
const position = (token) => numbersOf(token).map((value) => value * token.dots);

const countDark = (png) => readGray(png).dots.reduce((count, dot) => count + (dot < DARK), 0);

/** Why a PDF417 with too much data is not printed. parameters are those of ^B7. */
function describeOmission(parameters) {
  const [, , , columns, rows] = parameters.split(',').map((value) => parseInt(value, 10) || 0);
  const count = (number, name) => number && `${number} ${name}${number > 1 ? 's' : ''}`;
  const size = [count(rows, 'row'), count(columns, 'column')].filter(Boolean).join(' and ');
  return size
    ? `It is not printed: the data does not fit in ${size}. Allow more, or leave them out`
    : 'It is not printed: this is too much data for a PDF417';
}

const isText = ({ tokens }) => tokens.some(hasData) && !tokens.some(({ code }) => /^(?:B[^Y]|GS)$/.test(code));

/** Whether a field can be dark enough to hide a text: an image, or a box or shape with thick lines. */
const canHide = ({ tokens }) =>
  tokens.some((token) => {
    const at = THICKNESS[token.code];
    return at ? position(token)[at] >= SOLID : /^(?:GF|XG|IM)$/.test(token.code);
  });

/** How much of the ink of a text makes no difference on the label, from 0 to 1. */
function shareHidden(text, background, label) {
  let [ink, hidden] = [0, 0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] >= DARK) continue;
    ink++;
    if (background[i] < DARK === label[i] < DARK) hidden++;
  }
  return ink && hidden / ink;
}

// How far the ink reaches over each edge of the label, in dots
function overhang(png, { width, height }) {
  const image = readGray(png);
  let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (image.dots[y * image.width + x] >= DARK) continue;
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

/** How far ^LS and ^LT move all fields to the right and down, in dots. The last one of each counts. */
function shiftOf(tokens) {
  let [x, y] = [0, 0];
  for (const token of tokens) {
    if (!SHIFT.test(token.code) || !/\d/.test(token.parameters)) continue;
    const [dots] = position(token);
    if (token.code === 'LS') x = -dots;
    else if (Math.abs(dots) <= MAX_TOP) y = dots;
  }
  return [x, y];
}

/** Why a field that starts outside the label is not printed, or null. */
function startsOutside(field, { width, height }, shift) {
  const parts = originOfParts(field.tokens);
  const origin = field.tokens.find(({ code }) => (parts ? code === 'FM' : /^F[OT]$/.test(code)));
  if (!origin || !field.hasContent) return null;
  const [x, y] = position(origin).map((value, i) => Math.round(value + (parts ? 0 : field.home[i]) + shift[i]));
  // ^FT places the bottom of the field, and a field aligned to the right ends at x
  const isRight = (origin.parameters.split(',')[2]?.trim() || field.justification) === '1';
  const isEdge = origin.code === 'FT' || (!parts && isRight);
  if (isEdge ? x > width : x >= width) return `It starts at x ${x}, but the label is ${width} dots wide`;
  if (y >= height && origin.code !== 'FT') return `It starts at y ${y}, but the label is ${height} dots long`;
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
function onLargerPaper(prefix, fields, chosen, extraLines = 0) {
  const parts = [prefix, `^XA^LH${MARGIN},${MARGIN}`];
  for (const field of fields) {
    for (const token of field.tokens) {
      if (token.code === 'LH' || (token.code === 'FM' && chosen.has(field))) {
        const margin = MARGIN / token.dots;
        const [x, y = '0'] = token.parameters.split(',');
        const moved = [x, y].map((value) => (/E/i.test(value) ? value : (parseFloat(value) || 0) + margin));
        parts.push(`${token.text.slice(0, 3)}${moved}`);
      } else if (
        SHIFT.test(token.code) ||
        SETUP.test(token.code) ||
        (chosen.has(field) && !WHOLE_LABEL.test(token.code))
      ) {
        parts.push(extraLines && token.code === 'FB' ? withMoreLines(token, extraLines) : token.text);
      }
    }
  }
  return `${parts.join('')}^XZ`;
}

/**
 * Check a label. zpl is what is left after the stored formats and graphics are filled in, and size
 * is that of the paper in dots. Resolves to:
 * - problems: [{ index, id, severity, message }], where index tells which field of the label it is about
 * - skipped: [{ index, check, reason }] for what was not checked, see SKIPPED in index.js. index is undefined for all
 *   of the label
 * - fieldCount: the number of its fields
 *
 * drawn keeps what was drawn and what was found out about it, for the next check of nearly the same label.
 */
async function checkLayout(given, { density, drawn = new Map(), ...paperSize }) {
  // Doubled dots are checked as they are in the label, on paper that has half as many
  const isLarge = isDoubled(given);
  const [width, height] = [paperSize.width, paperSize.height].map((dots) => (isLarge ? halve(dots) : dots));
  const sent = given.replace(/\^JM[^^~]*/gi, '^FX'); // the number of fields stays the same
  const size = { density, width: width / dpi(density), height: height / dpi(density), unit: '1' };
  const zpl = await completePositions(sent, size);
  const start = Math.max(zpl.search(/\^XA/i), 0);
  const prefix = zpl.slice(0, start); // the graphics that it recalls
  const fields = groupFields(tokenize(zpl.slice(start)));
  const dpmm = parseFloat(density);
  const isTooLarge = (width + 2 * MARGIN) * (height + 2 * MARGIN) > MAX_PIXELS;
  const inches = (dots) => (isTooLarge ? 1 : (dots + 2 * MARGIN) / dpi(density));
  const paper = { density, width: inches(width), height: inches(height), unit: '1' };
  const problems = [];
  const severities = new Map(); // of the last problem of each field
  const report = (field, id, severity, message) => {
    problems.push({ index: field.index, id, severity, message });
    severities.set(field, severity);
  };
  const skipped = [];
  const skip = (field, check, reason) => skipped.push({ index: field?.index, check, reason });
  const unchecked = new Set(); // the fields for which there were too many images to draw

  let unit = DOTS;
  let home = [0, 0];
  let justification = '0'; // of ^FW
  for (const [index, field] of fields.entries()) {
    for (const token of field.tokens) {
      if (token.code === 'MU') unit = followUnit(token.parameters, dpmm, unit);
      token.dots = unit.dots; // in one unit
      if (token.code === 'FW') justification = token.parameters.split(',')[1]?.trim() || justification;
      if (token.code === 'LH') home = [...position(token), 0].slice(0, 2);
    }
    Object.assign(field, { index, home, justification });
  }
  const shift = shiftOf(fields.flatMap(({ tokens }) => tokens));
  let visible = [];
  for (const field of fields) {
    const outside = startsOutside(field, { width, height }, shift);
    if (outside) report(field, 'outside_label', 'warning', outside);
    else if (field.hasContent && !field.tokens.some(({ code }) => code === 'IL')) visible.push(field); // ^IL fills the label
  }

  let renders = 0;
  const entries = new Map(); // what drawn has, by the PNG
  let all; // the label with all of its fields
  const draw = async (chosen, extraLines) => {
    if (chosen.length === visible.length && !extraLines && all) return all;
    renders++;
    await new Promise(setImmediate); // so that the printer can answer meanwhile
    const own = onLargerPaper(prefix, fields, new Set(chosen), extraLines);
    const key = `${paper.density} ${paper.width} ${paper.height} ${own}`;
    if (!drawn.has(key)) drawn.set(key, { png: render(own, paper) });
    const entry = drawn.get(key);
    const png = await entry.png;
    entries.set(png, entry);
    if (chosen.length === visible.length && !extraLines) all = png;
    return png;
  };
  // What read(png) returns for a drawing. Unpacking one takes as long as drawing it
  const look = (png, name, read) => (entries.get(png)[name] ??= read(png));
  const canPrint = async (chosen) => {
    try {
      await draw(chosen);
      return true;
    } catch (err) {
      return err.message === PRINTS_NOTHING;
    }
  };
  const findCutOff = async (chosen) => {
    try {
      const png = await draw(chosen);
      const over = isTooLarge ? {} : look(png, `overhang ${width} ${height}`, () => overhang(png, { width, height }));
      return SIDES.some((side) => over[side]) && ['cut_off', 'warning', describeOverhang(over)];
    } catch (err) {
      if (err.message === PRINTS_NOTHING) return null;
      const reason = err.message
        .replace(/^Render error: (?:invalid data: )?/, '')
        .replace('unreachable', 'the renderer crashed');
      return ['not_printable', 'error', `It cannot be printed: ${reason}`];
    }
  };
  // One more line only makes a difference if there is text left for it
  const findLongText = async (chosen) => {
    let images;
    try {
      images = [await draw(chosen), await draw(chosen, 1)];
    } catch {
      return null; // there is no text to compare
    }
    const [as, longer] = images.map((png) => look(png, 'dark', countDark));
    if (as === longer) return null;
    const lines = linesOf(chosen[0].tokens.find(({ code }) => code === 'FB'));
    const room = lines === 1 ? 'the one line' : `the ${lines} lines`;
    const message = `The text does not fit in ${room} of ^FB, so printers print the rest over the last line`;
    return ['text_too_long', 'warning', message];
  };

  // Most barcodes cannot have the characters of a placeholder. Then a digit stands for its data
  const isBarcodeTemplate = ({ tokens }) => tokens.some(({ code }) => /^B[^Y]$/.test(code)) && isTemplate({ tokens });
  const templates = visible.filter(isBarcodeTemplate);
  if (templates.length && !(await canPrint(visible))) {
    for (const field of templates) {
      if (renders >= MAX_RENDERS) {
        unchecked.add(field);
        continue;
      }
      if (await canPrint([field])) continue;
      skip(field, 'layout', 'placeholder');
      for (const token of field.tokens) {
        if (hasData(token)) token.text = token.text.replace(new RegExp(PLACEHOLDER, 'g'), '0');
      }
      if (await canPrint([field])) continue;
      visible = visible.filter((other) => other !== field); // nothing can be told about it
      all = undefined;
    }
  }

  // Most labels have no problem, so all fields are tried at once, and then ever smaller parts of them
  const search = async (chosen, find) => {
    if (renders >= MAX_RENDERS) for (const field of chosen) unchecked.add(field);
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
    if (!barcode || !field.tokens.some(hasData)) continue;
    if (renders >= MAX_RENDERS) {
      unchecked.add(field);
      continue;
    }
    try {
      await draw([field]);
    } catch (err) {
      if (err.message === PRINTS_NOTHING)
        report(field, 'pdf417_too_much_data', 'error', describeOmission(barcode.parameters));
    }
  }

  const isBlock = ({ tokens }) =>
    tokens.some(({ code, parameters }) => code === 'FB' && parseFloat(parameters) > 0) &&
    !tokens.some(({ code }) => /^(?:B[^Y]|TB)$/.test(code));
  const hasPlaceholder = ({ tokens }) => tokens.some(({ code, text }) => code === 'FD' && PLACEHOLDER.test(text));
  const isBroken = (field) => severities.get(field) === 'error';
  const whyNotScanned = (field) => {
    if (isTemplate(field)) return 'placeholder';
    if (!isSupported(barcodeOf(field))) return 'unsupported';
    if (isTooLarge) return 'too_large';
    return severities.has(field) ? 'has_problem' : null;
  };
  if (isTooLarge) skip(null, 'layout', 'too_large');
  else {
    const blocks = visible.filter((field) => isBlock(field) && !isBroken(field));
    for (const field of blocks.filter(hasPlaceholder)) skip(field, 'layout', 'placeholder');
    await search(
      blocks.filter((field) => !hasPlaceholder(field)),
      findLongText
    );
  }
  const drawable = visible.filter((field) => !isBroken(field));
  const texts = drawable.filter((field) => isText(field));
  if (!isTooLarge && texts.length && drawable.some(canHide)) {
    const readDrawn = async (chosen) => {
      const png = await draw(chosen).catch(() => null);
      return png && readGray(png).dots;
    };
    const label = await readDrawn(drawable);
    const background = await readDrawn(drawable.filter((field) => !isText(field)));
    await search(texts, async (chosen) => {
      const drawn = label && background && (await readDrawn(chosen));
      if (!drawn || shareHidden(drawn, background, label) < (chosen.length > 1 ? Number.MIN_VALUE : HIDDEN))
        return null;
      return [
        'text_hidden',
        'warning',
        'The text cannot be seen on what is printed there. Add ^FR to print it in white on black, or move it',
      ];
    });
  }
  for (const field of unchecked) skip(field, 'layout', 'too_many_images');
  for (const field of fields) {
    const reason = barcodeOf(field) && field.tokens.some(hasData) && whyNotScanned(field);
    if (reason) skip(field, 'scan', reason);
  }
  if (!isTooLarge) {
    const canScan = (field) => field.tokens.some(hasData) && !whyNotScanned(field);
    // What cannot be printed cannot be scanned either
    const tryDraw = (chosen) => draw(chosen).catch(() => null);
    await scanBarcodes({
      fields,
      visible: drawable,
      canScan,
      draw: tryDraw,
      dpmm: isLarge ? dpmm / 2 : dpmm,
      report,
      skip: (field, reason) => skip(field, 'scan', reason),
    });
  }
  return { problems, skipped, fieldCount: fields.length };
}

module.exports = { PLACEHOLDER, checkLayout };
