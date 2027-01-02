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
const NO_MORE = { x: 0, y: 0 };
const DARK = 128;
const SIDES = ['left', 'top', 'right', 'bottom'];
const WHOLE_LABEL = /^(?:LL|PM|PO|PQ|PW)$/; // what moves or mirrors all of it is left out
const SHIFT = /^L[ST]$/; // moves all of it too, wherever it stands

const CUT = 10; // dots of a text that can be missing, on a printer with 8 dots per mm
const SOLID = 10; // dots. Nothing disappears on a thinner line
const HIDDEN = 0.8; // how much of a text, so that it cannot be read
const SPACE = 24; // dots between two words, where a line can go through a text
const SHARED = 5; // dots that two fields have in common. Fewer only touch
const THICKNESS = { GB: 2, GC: 1, GD: 2, GE: 2 }; // the parameter with the thickness of a line

// Of a template, such as {{name}}, {name}, {} or <name>: its length says nothing about the text. JSON and XML are data
const PLACEHOLDER = new RegExp(
  [
    '\\{\\{[^{}]*\\}\\}',
    '<%[^>]*%>',
    '\\{\\s*[^{}\\s"\'][^{}]*\\}',
    '(?<!["\'\\]]\\s*:\\s*|\\[\\s*|\\}\\s*,\\s*)\\{\\s*\\}',
    '<([^<>="/?!][^<>="/]*)>(?![^]*</\\1\\s*>)',
  ].join('|')
);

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

/** Where a drawing is dark, as a sorted list. Its width tells where a row starts. */
function listDark(png) {
  const { width, dots } = readGray(png);
  const list = [];
  for (let i = 0; i < dots.length; i++) if (dots[i] < DARK) list.push(i);
  return { width, list };
}

/** The same with the spaces between letters and words */
function fillSpaces({ width, list }) {
  const filled = [];
  for (const dot of list) {
    const last = filled.at(-1) ?? -Infinity;
    const isNear = dot - last <= SPACE && Math.floor(dot / width) === Math.floor(last / width);
    for (let i = isNear ? last + 1 : dot; i <= dot; i++) filled.push(i);
  }
  return { width, list: filled };
}

/** How many dots of a drawing are in the box around another one */
function countInside({ width, list }, { list: inner }) {
  let [left, right] = [Infinity, -1];
  for (const dot of inner) [left, right] = [Math.min(left, dot % width), Math.max(right, dot % width)];
  const [top, bottom] = [inner[0], inner.at(-1)].map((dot) => Math.floor(dot / width));
  const isInside = (dot) => dot % width >= left && dot % width <= right;
  return list.filter((dot) => dot >= top * width && dot < (bottom + 1) * width && isInside(dot)).length;
}

/** The dots that two sorted lists have in common */
function sharedOf({ list: one }, { list: other }) {
  const shared = [];
  for (let i = 0, j = 0; i < one.length && j < other.length;) {
    if (one[i] === other[j]) shared.push(one[i]);
    if (one[i] < other[j]) i++;
    else j++;
  }
  return shared;
}

const countShared = (one, other) => sharedOf(one, other).length;

/**
 * The numbers of the texts that may be printed over each other or over lines, in order, with few drawings. Each bit of
 * these numbers parts the texts into two sets. If two texts have a dot in common, it is in both sets of each bit in
 * which their numbers differ, and the other bits of both are those of the sets that have it.
 */
async function findSuspects(texts, lines, darkOf) {
  const bits = Math.ceil(Math.log2(texts.length)) || 1; // for one text too, to compare it with the lines
  const sets = [];
  for (let at = 0; at < bits * 2; at++) {
    const isIn = (_, i) => ((i >> (at >> 1)) & 1) === (at & 1);
    sets.push(await darkOf(texts.filter(isIn)));
  }
  const suspects = new Set();
  const find = (listed, isCounted) => {
    const seen = new Map(); // by the dot, the sets that have it
    listed.forEach(({ list }, at) => {
      for (const dot of list) if (isCounted(dot)) seen.set(dot, (seen.get(dot) ?? 0) | (1 << at));
    });
    const counts = new Map(); // of the dots with the same sets
    for (const mask of seen.values()) counts.set(mask, (counts.get(mask) ?? 0) + 1);
    return counts;
  };
  const add = (mask) => {
    for (const i of texts.keys()) {
      const isIn = (bit) => mask & (1 << (2 * bit + ((i >> bit) & 1)));
      if (Array.from({ length: bits }, (_, bit) => bit).every(isIn)) suspects.add(i);
    }
  };
  const both = new Set();
  for (let bit = 0; bit < bits; bit++) for (const dot of sharedOf(sets[2 * bit], sets[2 * bit + 1])) both.add(dot);
  for (const [mask, count] of find(sets, (dot) => both.has(dot))) if (count >= SHARED) add(mask);
  if (lines.list.length) {
    const drawn = new Set(lines.list);
    for (const mask of find(sets.map(fillSpaces), (dot) => drawn.has(dot)).keys()) add(mask);
  }
  return new Set([...suspects].sort((a, b) => a - b));
}

const dataOf = ({ tokens }) => tokens.findLast(hasData)?.parameters.trim();
const quote = (text) => JSON.stringify(text.length > 30 ? `${text.slice(0, 30)}...` : text);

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

/** Why a field that starts outside the label is not printed, as { message, isRight }, or null. */
function startsOutside(field, { width, height }, shift) {
  const parts = originOfParts(field.tokens);
  const origin = field.tokens.find(({ code }) => (parts ? code === 'FM' : /^F[OT]$/.test(code)));
  if (!origin || !field.hasContent) return null;
  const [x, y] = position(origin).map((value, i) => Math.round(value + (parts ? 0 : field.home[i]) + shift[i]));
  // ^FT places the bottom of the field, and a field aligned to the right ends at x
  const isRight = (origin.parameters.split(',')[2]?.trim() || field.justification) === '1';
  const isEdge = origin.code === 'FT' || (!parts && isRight);
  if (isEdge ? x > width : x >= width)
    return { message: `It starts at x ${x}, but the label is ${width} dots wide`, isRight: true };
  if (y >= height && origin.code !== 'FT')
    return { message: `It starts at y ${y}, but the label is ${height} dots long`, isRight: false };
  return null;
}

// The lines that a text block may have
const linesOf = ({ parameters }) => Math.max(parseInt(parameters.split(',')[1], 10) || 1, 1);

function withMoreLines(block, count) {
  const values = block.parameters.split(',');
  values[1] = linesOf(block) + count;
  return `^FB${values}`;
}

// Room for at least a part of one more line
const withMoreHeight = (block) => {
  const values = block.parameters.split(',');
  values[2] = (parseFloat(values[2]) || 0) + MARGIN / block.dots;
  return `^TB${values}`;
};

// How far one more line can move the others of this field, as { x, y } in dots, or null if it cannot. That is the case if the
// text is turned or at ^FT. label has the tokens of all fields, because ^CF and ^FW can stand in another one
function pitchOf({ tokens }, label) {
  const block = tokens.find(({ code }) => code === 'FB');
  const own = tokens.filter(({ code }) => /^A@?$/.test(code));
  const sizes = [
    ...own.flatMap(({ parameters, dots }) =>
      parameters
        .split(',')
        .slice(1, 3)
        .map((size) => parseFloat(size) * dots)
    ),
    ...label
      .filter(({ code }) => code === 'CF')
      .flatMap(({ parameters, dots }) =>
        parameters
          .split(',')
          .slice(1)
          .map((size) => parseFloat(size) * dots)
      ),
  ].filter(Number.isFinite);
  const letter = own.map(({ code, parameters }) => parameters[code === 'A' ? 1 : 0]).at(-1) ?? '';
  const isKnown = /[NRIB]/i.test(letter);
  const turn = isKnown || label.some(({ code }) => code === 'FW') ? letter.toUpperCase() : 'N';
  if (turn === 'N' && !tokens.some(({ code }) => code === 'FT')) return null;
  const space = Math.abs(parseFloat(block.parameters.split(',')[2]) || 0) * block.dots;
  const pitch = Math.ceil(Math.max(...sizes, 100) * 1.2 + space);
  return { x: /[NI]/.test(turn) ? 0 : pitch, y: /[RB]/.test(turn) ? 0 : pitch };
}

// The label with only some of its fields, moved to the middle of the larger paper. extraLines are added to
// each text block, and height to those of ^TB. more is how much wider the margins are.
function onLargerPaper(prefix, fields, chosen, { extraLines = 0, more = NO_MORE } = {}) {
  const margins = [MARGIN + more.x, MARGIN + more.y];
  const parts = [prefix, `^XA^LH${margins}`];
  for (const field of fields) {
    for (const token of field.tokens) {
      if (token.code === 'LH' || (token.code === 'FM' && chosen.has(field))) {
        const [x, y = '0'] = token.parameters.split(',');
        const moved = [x, y].map((value, i) =>
          /E/i.test(value) ? value : (parseFloat(value) || 0) + margins[i] / token.dots
        );
        parts.push(`${token.text.slice(0, 3)}${moved}`);
      } else if (
        SHIFT.test(token.code) ||
        SETUP.test(token.code) ||
        (chosen.has(field) && !WHOLE_LABEL.test(token.code))
      ) {
        if (extraLines && token.code === 'FB') parts.push(withMoreLines(token, extraLines));
        else parts.push(extraLines && token.code === 'TB' ? withMoreHeight(token) : token.text);
      }
    }
  }
  return `${parts.join('')}^XZ`;
}

/**
 * Check a label. zpl is what is left after the stored formats and graphics are filled in, and size
 * is that of the paper in dots. Resolves to:
 * - problems: [{ index, id, severity, message, isRight }], where index tells which field of the label it is about, and
 *   isRight whether it reaches over the right edge
 * - skipped: [{ index, check, reason }] for what was not checked, see SKIPPED in index.js. index is undefined for all
 *   of the label
 * - fieldCount: the number of its fields
 *
 * withOverlaps also looks for texts that are printed over each other or over lines. It takes more time, and can be meant.
 * drawn keeps what was drawn and what was found out about it, for the next check of nearly the same label.
 */
async function checkLayout(given, { density, drawn = new Map(), withOverlaps = false, ...paperSize }) {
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
  const report = (field, id, severity, message, isRight = false) => {
    problems.push({ index: field.index, id, severity, message, isRight });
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
  const allTokens = fields.flatMap(({ tokens }) => tokens);
  const shift = shiftOf(allTokens);
  let visible = [];
  for (const field of fields) {
    const outside = startsOutside(field, { width, height }, shift);
    if (outside) report(field, 'outside_label', 'warning', outside.message, outside.isRight);
    else if (field.hasContent && !field.tokens.some(({ code }) => code === 'IL')) visible.push(field); // ^IL fills the label
  }

  let renders = 0;
  const entries = new Map(); // what drawn has, by the PNG
  let all; // the label with all of its fields
  const draw = async (chosen, { extraLines = 0, more = NO_MORE } = {}) => {
    const isWhole = chosen.length === visible.length && !extraLines && more === NO_MORE;
    if (isWhole && all) return all;
    renders++;
    await new Promise(setImmediate); // so that the printer can answer meanwhile
    const on = { ...paper, width: inches(width + 2 * more.x), height: inches(height + 2 * more.y) };
    const own = onLargerPaper(prefix, fields, new Set(chosen), { extraLines, more });
    const key = `${on.density} ${on.width} ${on.height} ${own}`;
    if (!drawn.has(key)) drawn.set(key, { png: render(own, on) });
    const entry = drawn.get(key);
    const png = await entry.png;
    entries.set(png, entry);
    if (isWhole) all = png;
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
      return SIDES.some((side) => over[side]) && ['cut_off', 'warning', describeOverhang(over), over.right > 0];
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
    const isLonger = async (more) => {
      const images = [await draw(chosen, { more }), await draw(chosen, { extraLines: 1, more })];
      const [as, longer] = images.map((png) => look(png, 'dark', countDark));
      return as !== longer;
    };
    try {
      if (!(await isLonger(NO_MORE))) return null;
      // Those of a large font can leave the paper by that
      const more = chosen.length === 1 ? pitchOf(chosen[0], allTokens) : null;
      if (more) {
        const pixels = (width + 2 * (MARGIN + more.x)) * (height + 2 * (MARGIN + more.y));
        if (pixels > 2 * MAX_PIXELS) {
          skip(chosen[0], 'layout', 'too_large');
          return null;
        }
        if (!(await isLonger(more))) return null;
      }
    } catch {
      return null; // there is no text to compare
    }
    const lines = linesOf(chosen[0].tokens.find(({ code }) => code === 'FB'));
    const room = lines === 1 ? 'the one line' : `the ${lines} lines`;
    const message = `The text does not fit in ${room} of ^FB, so printers print the rest over the last line`;
    return ['text_too_long', 'warning', message];
  };

  // ^TB cuts off what is below it. A few dots of a letter make no difference
  const findCutText = async (chosen) => {
    const images = await Promise.all([draw(chosen), draw(chosen, { extraLines: 1 })]).catch(() => null);
    if (!images) return null; // there is no text to compare
    const [as, higher] = images.map((png) => look(png, 'dark', countDark));
    if (higher - as <= (CUT * dpmm) / 8) return null;
    return ['text_block_too_low', 'warning', 'The text does not fit in the height of ^TB, so the rest is not printed'];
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
  const isFixedBlock = ({ tokens }) =>
    tokens.some(({ code }) => code === 'TB') && !tokens.some(({ code }) => /^(?:B[^Y]|FB)$/.test(code));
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
    for (const [isOne, find] of [
      [isBlock, findLongText],
      [isFixedBlock, findCutText],
    ]) {
      const blocks = visible.filter((field) => isOne(field) && !isBroken(field));
      for (const field of blocks.filter(hasPlaceholder)) skip(field, 'layout', 'placeholder');
      await search(
        blocks.filter((field) => !hasPlaceholder(field)),
        find
      );
    }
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
  // Reversed texts are meant to be on something
  const isReversed = fields.some(({ tokens }) =>
    tokens.some(({ code, parameters }) => code === 'LR' && /^Y/i.test(parameters))
  );
  const isHidden = (field) => problems.some(({ index, id }) => index === field.index && id === 'text_hidden');
  const plain = texts.filter((field) => !isHidden(field) && !field.tokens.some(({ code }) => code === 'FR'));
  if (withOverlaps && !isTooLarge && !isReversed && plain.length) {
    const darkOf = async (chosen) => {
      const png = chosen.length && (await draw(chosen).catch(() => null));
      return png ? look(png, 'list', listDark) : { width: 1, list: [] };
    };
    const lines = await darkOf(drawable.filter((field) => !isText(field)));
    const suspects = await findSuspects(plain, lines, darkOf);
    for (const [i, field] of plain.entries()) {
      if (!suspects.has(i)) continue;
      const own = await darkOf([field]);
      let under = null;
      for (const at of suspects) {
        if (at >= i || under) continue;
        // The same text twice, a dot apart, is bold
        const isOver = dataOf(plain[at]) !== dataOf(field) && countShared(own, await darkOf([plain[at]])) >= SHARED;
        if (isOver) under = plain[at];
      }
      if (under) report(field, 'text_overlaps', 'warning', `It is printed over the text ${quote(dataOf(under))}`);
      else if (own.list.length && countInside(lines, own) >= SHARED)
        report(field, 'text_overlaps', 'warning', 'It is printed over a line, a box, an image or a barcode');
    }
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
      paper: { left: MARGIN, top: MARGIN, right: MARGIN + width - 1, bottom: MARGIN + height - 1 },
      dpmm: isLarge ? dpmm / 2 : dpmm,
      report,
      skip: (field, reason) => skip(field, 'scan', reason),
    });
  }
  return { problems, skipped, fieldCount: fields.length };
}

module.exports = { PLACEHOLDER, checkLayout };
