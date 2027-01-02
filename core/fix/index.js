/**
 * Corrects mistakes of a label that have one obvious correction, with as small a change as possible. Everything else
 * stays as it was sent. A change only counts if the check then finds fewer mistakes, and no new one. Where a field is
 * printed is a guess, so nothing is changed if something on the label still has no good place after all corrections.
 */
const { COMMANDS } = require('../check/commands');
const { decodeHex, indicatorOf, splitCodes } = require('../hex');
const { Prefixes } = require('../prefixes');
const { groupFields, tokenize } = require('../tokens');
const { inchesToDots, labelSize } = require('../units');
const { countCovered, grow, hasInkIn, listFields, measure } = require('./boxes');

const MAX_CHANGES = 10; // for one text
const MAX_TRIES = 40; // checks for one text
const MAX_FAILED = 6; // places or sizes for one finding. If the nearest do not help, the others rarely do
const MAX_LINES = 20; // that a ^FB gets in addition
const MAX_HEIGHTS = 10; // for a ^TB, each a quarter more than the one before
const QUIET_BARS = 10; // free beside a barcode
const GAP = 20; // dots between a field that is moved and the others
const NEAR = 80; // dots. A text that overlaps another one is not moved further, because it would lose its context
const SMALLEST = 0.6; // of its size, for a text that is too wide
const MIN_MARGIN = 10;
const ENDS_FIELD = /^(?:missing_fs|duplicate_data)$/; // what the fields have changes then
const CHANGES_DATA = /^(?:qr_header_missing|hex_replaces_text)$/; // on purpose, so that it is printed as it was written
const PLACES =
  /^(?:cut_off|outside_label|text_(?:too_long|block_too_low|hidden|overlaps)|barcode_(?:covered|too_close|near_edge|inverted))$/;
const SAYS_NOTHING = /^(?:text_(?:overlaps|block_too_low)|barcode_near_edge)$/; // about the other corrections
const EDGE = /^(?:cut_off|outside_label)$/; // corrected by changing only the field itself
const CAUSE = 'print_width_narrow'; // tells of the same mistakes as EDGE
const DATA = /^F[DV]$/;
const BARCODE = /^B[^Y]$/;
const LOOKALIKES = { 0: 'O', O: '0', 1: 'I', I: '1', 5: 'S', S: '5', 8: 'B', B: '8', 2: 'Z', Z: '2' };
const QR_SHIFT = 10; // dots
const MODULE = { BQ: 2, BX: 1, BO: 1, B0: 1 }; // the parameter with the size of the squares

const valuesOf = ({ parameters }) => parameters.trim().split(',');
const withValue = (token, i, value) => {
  const values = valuesOf(token);
  while (values.length <= i) values.push('');
  values[i] = value;
  return `${token.text.slice(0, token.name.length)}${values.join(',')}`;
};
/** Replaces a token, and keeps the line break after it. */
const replace = (token, text) => ({ start: token.start, end: token.start + token.text.trimEnd().length, text });
const insert = (at, text) => ({ start: at, end: at, text });

function apply(zpl, edits) {
  return [...edits]
    .sort((a, b) => b.start - a.start)
    .reduce((text, { start, end, text: added }) => text.slice(0, start) + added + text.slice(end), zpl);
}

/** What a label has to keep: its texts and the data of its barcodes, with their kind. */
const contentOf = (zpl) =>
  JSON.stringify(
    groupFields(tokenize(zpl)).flatMap((tokens) => {
      const data = tokens.filter(({ code }) => DATA.test(code ?? ''));
      const { code = null } = tokens.findLast(({ code: each }) => BARCODE.test(each ?? '')) ?? {};
      return data.map(({ parameters }) => [code, parameters.trimEnd()]);
    })
  );

const isAt = ({ start, end }, finding) => start >= finding.start && start < finding.end;

/** Each of these returns the possible corrections of a finding, the best one first, as lists of edits. */
function* fixCommand({ zpl, finding }) {
  const token = tokenize(zpl).find(({ start }) => start === finding.start);
  const code = /^[\^~]([A-Z0-9@]{2})/i.exec(token?.text)?.[1].toUpperCase();
  if (!code) return;
  for (const i of [1, 0]) {
    const meant = [...code].map((letter, at) => (at === i ? LOOKALIKES[letter] : letter)).join('');
    if (!COMMANDS[token.text[0]].has(meant)) continue;
    yield [{ start: token.start + 1, end: token.start + 3, text: meant }];
  }
}

function* fixFile({ zpl, finding }) {
  const tokens = tokenize(zpl);
  const nameOf = (token) =>
    valuesOf(token)[0]
      .trim()
      .toUpperCase()
      .replace(/\.[A-Z]*$/, '');
  const isFormat = finding.id === 'format_missing';
  const named = (test) => tokens.filter(({ code }) => test.test(code ?? ''));
  const stored = named(isFormat ? /^DF$/ : /^D[GY]$/);
  const recalls = named(isFormat ? /^XF$/ : /^(?:XG|IM)$/);
  const unused = stored.filter((each) => !recalls.some((other) => nameOf(other) === nameOf(each)));
  const wrong = recalls.find((token) => isAt(token, finding));
  if (!wrong || unused.length !== 1) return; // which one is meant is not clear
  yield [replace(wrong, withValue(wrong, 0, valuesOf(unused[0])[0].trim()))];
}

function* fixEnd({ zpl, finding }) {
  if (finding.id === 'missing_xz') yield [insert(zpl.trimEnd().length, '^XZ')];
  if (finding.id === 'missing_fs') yield [insert(finding.end, '^FS')];
  if (finding.id === 'duplicate_data') {
    // The field before the last ^FO has no end
    const tokens = tokenize(zpl).filter(({ start }) => start < finding.start);
    const at = tokens.findLastIndex(({ code }) => /^F[OT]$/.test(code ?? ''));
    if (at > 0) yield [insert(tokens[at - 1].start + tokens[at - 1].text.trimEnd().length, '^FS')];
  }
  if (finding.id === 'utf8_misread') {
    const start = tokenize(zpl).findLast(({ name, start: at }) => name === '^XA' && at < finding.start);
    if (start) yield [insert(start.start + 3, '^CI28')];
  }
}

/** What a field needs in addition, so that its data is printed as it was written. */
function* fixData({ zpl, finding }) {
  const tokens = groupFields(tokenize(zpl)).find((field) => field.some((token) => isAt(token, finding)));
  const findLast = (test) => tokens?.findLast(({ code }) => test.test(code ?? ''));
  const data = findLast(DATA);
  if (!data) return;
  if (finding.id === 'qr_header_missing') yield [insert(data.start + data.name.length, 'QA,')];
  if (finding.id === 'datamatrix_quality') {
    const barcode = findLast(/^BX$/);
    yield [replace(barcode, withValue(barcode, 2, '200'))];
  }
  if (finding.id === 'text_hidden' && !findLast(/^FR$/)) yield [insert(data.start, '^FR')];
  // A barcode can be right as it is, and another one would be read from it then. The finding tells what to write
  if (finding.id === 'hex_replaces_text' && !findLast(BARCODE)) {
    const mark = indicatorOf(tokens);
    const code = mark + mark.charCodeAt(0).toString(16).toUpperCase();
    const isMeant = (text) => !/^[A-Z\d]$/i.test(decodeHex(text, mark));
    const written = splitCodes(data.parameters, mark)
      .map(({ codes, text }) => text ?? codes.map((each) => (isMeant(each) ? each : code + each.slice(1))).join(''))
      .join('');
    yield [replace(data, `${data.name}${written}`.trimEnd())];
  }
}

/** The size of the bars that counts for a field, and the ^BY in it */
function barsOf(zpl, field) {
  const all = tokenize(zpl).filter(({ code, start }) => code === 'BY' && start < field.tokens.at(-1).end);
  const size = all.map((token) => parseInt(valuesOf(token)[0], 10)).findLast((value) => value > 0) ?? 2;
  return { size, own: field.find(/^BY$/) };
}

/** Smaller bars or squares. The barcodes after it keep theirs. */
function* shrinkBarcode({ zpl, fields, field, fits }) {
  const barcode = field.find(BARCODE);
  const at = MODULE[barcode.code];
  if (at) {
    const size = parseInt(valuesOf(barcode)[at], 10);
    for (let less = size - 1; less >= 2; less--)
      if (fits(less / size)) yield [replace(barcode, withValue(barcode, at, less))];
    return;
  }
  const { size, own } = barsOf(zpl, field);
  const next = fields.find(({ index, find }) => index > field.index && find(BARCODE) && !MODULE[find(BARCODE).code]);
  const restore = next && !next.find(/^BY$/) ? [insert(next.find(BARCODE).start, `^BY${size}`)] : [];
  for (let less = size - 1; less >= 1; less--) {
    if (!fits(less / size)) continue;
    yield [own ? replace(own, withValue(own, 0, less)) : insert(barcode.start, `^BY${less}`), ...restore];
  }
}

/** A smaller font. Only the font 0 has every size. */
function* shrinkText({ zpl, field, fits }) {
  const font = field.find(/^A$/);
  const standard = tokenize(zpl).findLast(({ code, start }) => code === 'CF' && start < field.tokens.at(-1).end);
  const values = font ? valuesOf(font) : standard ? valuesOf(standard) : [];
  const [height, width] = [1, 2].map((i) => parseInt(values[i], 10) || 0);
  if (!/^0/.test(values[0] ?? '') || !(height || width)) return;
  const turned = (font && values[0].trim()) || '0';
  for (let scale = 0.98; scale >= SMALLEST; scale -= 0.02) {
    if (!fits(scale)) continue;
    const size = [height, width].map((value) => value && Math.floor(value * scale)).filter(Boolean);
    const text = `^A${[turned, ...size]}`;
    yield [font ? replace(font, text) : insert(field.find(DATA).start, text)];
  }
}

/** A QR code is printed lower by the height of ^BY, which is 10 without one. Few know this, so it is rarely meant. */
function* raiseQrCode({ zpl, fields, field }) {
  const barcode = field.find(/^BQ$/);
  if (!barcode) return;
  const heightOf = (token) => parseInt(valuesOf(token)[2], 10);
  const height = tokenize(zpl)
    .filter(({ code, start }) => code === 'BY' && start < barcode.start)
    .map(heightOf)
    .findLast((value) => value > 0);
  if (!(height > QR_SHIFT)) return;
  const next = fields.find(({ index, find }) => index > field.index && find(BARCODE) && !find(/^BQ$/));
  const restore = next && !(heightOf(next.find(/^BY$/) ?? { parameters: '' }) > 0);
  yield [
    insert(barcode.start, `^BY,,${QR_SHIFT}`),
    ...(restore ? [insert(next.find(BARCODE).start, `^BY,,${height}`)] : []),
  ];
}

const moveTo = (field, { x, y }) => {
  const origin = field.find(/^FO$/);
  const [left = '0', top = '0', ...rest] = valuesOf(origin);
  const moved = [
    (parseInt(left, 10) || 0) + Math.round(x - field.box.left),
    (parseInt(top, 10) || 0) + Math.round(y - field.box.top),
  ];
  if (moved.some((value) => value < 0)) return null;
  return [replace(origin, `^FO${[...moved, ...rest]}`)];
};

/** The places for a field that are free of all others, the nearest one first. */
function findPlaces(field, fields, { right, bottom, margin }, xs, gap = GAP) {
  const [width, height] = [field.box.right - field.box.left, field.box.bottom - field.box.top];
  const others = fields.filter((other) => other !== field);
  const ys = [field.box.top, ...others.map(({ box }) => box.bottom + gap)];
  const places = xs.flatMap((x) => ys.map((y) => ({ x, y })));
  const isFree = ({ x, y }) => {
    const box = { left: x, top: y, right: x + width, bottom: y + height };
    if (x < margin || y < MIN_MARGIN || box.right > right || box.bottom > bottom) return false;
    return !others.some((other) => hasInkIn(other, grow(box, field.find(BARCODE) ? GAP + 10 : GAP / 2)));
  };
  const distance = ({ x, y }) => Math.abs(x - field.box.left) + Math.abs(y - field.box.top);
  return places.filter(isFree).sort((a, b) => distance(a) - distance(b));
}

/** A smaller font for a text in one line of a ^FB. Its width tells nothing, because the block has cut it. */
function* shrinkInBlock(zpl, field) {
  yield* shrinkText({ zpl, field, fits: (scale) => Math.round(scale * 100) % 4 === 0 });
}

function* fixBlock({ zpl, finding }) {
  const field = listFields(zpl).find(({ tokens }) => tokens.some((token) => isAt(token, finding)));
  const block = field?.find(/^FB$/);
  if (!block) return;
  const lines = parseInt(valuesOf(block)[1], 10) || 1;
  const words = field.find(DATA).parameters.trim().split(/\s/);
  if (lines === 1 && words.length === 1) yield* shrinkInBlock(zpl, field); // it would be divided in the word
  for (let more = 1; more <= MAX_LINES; more++) yield [replace(block, withValue(block, 1, lines + more))];
}

/** More height for a ^TB. */
function* fixHeight({ zpl, finding }) {
  const field = listFields(zpl).find(({ tokens }) => tokens.some((token) => isAt(token, finding)));
  const block = field?.find(/^TB$/);
  const height = parseInt(valuesOf(block ?? { parameters: '' })[2], 10);
  if (!(height > 0)) return;
  for (let i = 1; i <= MAX_HEIGHTS; i++) yield [replace(block, withValue(block, 2, Math.ceil(height * 1.25 ** i)))];
}

/** Away from the edge of the label, as far as its bars need. */
function* leaveEdge(zpl, field, paper) {
  const free = QUIET_BARS * barsOf(zpl, field).size;
  const { left, top, right, bottom } = field.box;
  const x = Math.max(Math.min(left, paper.width - free - (right - left) - 1), free);
  const y = Math.max(Math.min(top, paper.height - free - (bottom - top) - 1), free);
  for (const place of [
    { x, y: top },
    { x: left, y }, // it is turned
  ]) {
    const move = moveTo(field, place);
    if (move) yield move;
  }
}

/** How wide the label of a token is printed, in dots. Its ^PW can be narrower than the paper, and that of an earlier label counts. */
function widthAt(zpl, { start }, paper) {
  const tokens = tokenize(zpl);
  const end = tokens.find((token) => token.name === '^XZ' && token.start >= start)?.start ?? zpl.length;
  const widths = tokens
    .filter((token) => token.code === 'PW' && token.start < end)
    .map((token) => parseInt(valuesOf(token)[0], 10));
  return Math.min(widths.findLast((width) => width >= 2) ?? paper.width, paper.width);
}

async function* fixLayout(context) {
  const { zpl, finding, drawn } = context;
  const all = listFields(zpl);
  const found = all.find(({ tokens }) => tokens.some((token) => isAt(token, finding)));
  if (found) yield* raiseQrCode({ zpl, fields: all, field: found });
  const fields = await measure(zpl, context.paper, drawn);
  const paper = { ...context.paper, width: widthAt(zpl, finding, context.paper) };
  const field = fields?.find(({ tokens }) => tokens.some((token) => isAt(token, finding)));
  if (!field?.find(/^FO$/)) return;
  // The others show which margin the label has
  const inside = fields.filter((other) => other !== field && other.box.right < paper.width).map(({ box }) => box.left);
  const margin = Math.max(Math.min(...inside, 40), MIN_MARGIN);
  const area = { right: paper.width - margin, bottom: paper.height - margin, margin };
  const { box } = field;
  const width = box.right - box.left + 1;

  if (finding.id === 'cut_off' || finding.id === 'outside_label') {
    const xs = [box.left, area.right - width].filter((x) => x <= box.left);
    for (const place of findPlaces(field, fields, area, xs)) {
      const move = moveTo(field, place);
      if (move) yield move;
    }
    const isBarcode = !!field.find(BARCODE);
    const block = field.find(/^FB$/);
    if (block && !isBarcode && (parseInt(valuesOf(block)[1], 10) || 1) === 1) yield* shrinkInBlock(zpl, field);
    if (!isBarcode && (!field.find(DATA) || block || field.find(/^TB$/))) return;
    // A barcode needs its margin, and a text may use a part of it
    const edge = isBarcode ? area.right : paper.width - MIN_MARGIN;
    const fits = (scale) => box.left + width * scale <= edge;
    yield* (isBarcode ? shrinkBarcode : shrinkText)({ zpl, fields, field, fits });
    return;
  }
  if (finding.id === 'barcode_near_edge') {
    yield* leaveEdge(zpl, field, paper);
    return;
  }
  if (finding.id === 'text_overlaps') {
    const under = fields.filter((other) => other !== field && other.index < field.index && hasInkIn(other, box));
    const texts = under.filter((other) => other.find(DATA) && !other.find(BARCODE));
    const isUnder = (other) =>
      other.find(BARCODE) ? box.bottom > other.box.bottom : box.top - other.box.top > (box.bottom - box.top) / 2;
    const isBelow = under.length > 0 && under.every((other) => other.find(DATA) && isUnder(other));
    const moves = findPlaces(field, fields, area, [box.left], GAP / 2 + 1)
      .filter(({ y }) => Math.abs(y - box.top) <= NEAR)
      .map((place) => moveTo(field, place))
      .filter(Boolean);
    if (isBelow) yield* moves;
    if (fields.some((other) => other !== field && other.find(BARCODE) && hasInkIn(other, box))) return;
    // In the same line, or in a box, its place is right and one of them is too wide
    for (const each of [field, ...texts]) {
      if (each.find(/^(?:FB|TB)$/)) continue;
      const { left, top, right, bottom } = each.box;
      const shrink = (scale) => ({
        left,
        top,
        right: left + (right - left) * scale + GAP / 2,
        bottom: top + (bottom - top) * scale,
      });
      const fits = (scale) => !fields.some((other) => other !== each && hasInkIn(other, shrink(scale)));
      for (const edits of shrinkText({ zpl, field: each, fits })) {
        yield edits;
        break;
      }
    }
    return;
  }
  // Something is in the way of a barcode
  const around = grow(box, GAP * 2, 0);
  const inTheWay = fields.filter((other) => other !== field && hasInkIn(other, around));
  const [other] = inTheWay;
  if (inTheWay.length !== 1 || !other.find(DATA) || !other.find(/^FO$/)) return;
  const moved = other.find(BARCODE) ? [field, other] : [other];
  for (const each of moved) {
    for (const place of findPlaces(each, fields, area, [each.box.left])) {
      const move = moveTo(each, place);
      if (move) yield move;
    }
  }
}

/** Whether a line, box or image of these findings is wider than the label. No place is right for it, and none gets smaller. */
async function isTooWide(zpl, findings, paper, drawn) {
  const fields = (await measure(zpl, paper, drawn)) ?? [];
  return fields.some(
    ({ box, tokens, find }) =>
      !find(DATA) &&
      box.right - box.left >= widthAt(zpl, tokens[0], paper) &&
      findings.some((each) => tokens.some((token) => isAt(token, each)))
  );
}

const FIXES = {
  unknown_command: fixCommand,
  format_missing: fixFile,
  graphic_missing: fixFile,
  missing_xz: fixEnd,
  missing_fs: fixEnd,
  duplicate_data: fixEnd,
  utf8_misread: fixEnd,
  qr_header_missing: fixData,
  datamatrix_quality: fixData,
  hex_replaces_text: fixData,
  text_hidden: fixData,
  text_too_long: fixBlock,
  text_block_too_low: fixHeight,
  text_overlaps: fixLayout,
  cut_off: fixLayout,
  outside_label: fixLayout,
  barcode_covered: fixLayout,
  barcode_too_close: fixLayout,
  barcode_near_edge: fixLayout,
};

const keyOf = ({ id, command }) => `${id} ${command}`;

/** Whether the check finds fewer mistakes than before, and none of another kind */
function isBetter(now, before) {
  const weigh = ({ counts }) => counts.error * 1000 + counts.warning;
  const known = new Set(before.findings.map(keyOf));
  const worse = now.findings.filter(({ id, severity }) => severity !== 'info' && id !== CAUSE);
  // A command that was not known can have mistakes that could not be found before
  return weigh(now) < weigh(before) && worse.every((finding) => known.has(keyOf(finding)));
}

/** Whether a changed text or barcode now covers more of the other fields, which the check only notices for barcodes. */
async function covers(zpl, before, { paper, drawn }) {
  const [now, then] = [zpl, before].map(listFields);
  if (now.length !== then.length) return false;
  const written = ({ tokens }) => tokens.map(({ text }) => text.trim()).join('');
  for (const [i, field] of now.entries()) {
    if (written(field) === written(then[i])) continue;
    const [more, less] = [
      await countCovered(zpl, field.index, paper, drawn),
      await countCovered(before, then[i].index, paper, drawn),
    ];
    if (more > less) return true;
  }
  return false;
}

/**
 * inspectWith(zpl, { drawn }) resolves to the findings as VirtualPrinter.inspect() does. size has the paper as render() needs it.
 * Resolves to { zpl, changes, report }: changes are [{ id, message, line, before, after }], where before and after are
 * the commands that differ, and report is what inspect() tells about that ZPL, which is the one that was sent if changes
 * is empty.
 */
async function fix(sent, size, inspectWith) {
  const checked = new Map();
  let withOverlaps = false; // they take long to find, so only when all else is corrected
  const reports = new Map(); // by what inspect() depends on, because some places are tried twice
  const inspect = (zpl) => {
    const key = `${withOverlaps} ${zpl}`;
    if (!reports.has(key)) reports.set(key, inspectWith(zpl, { drawn: checked, withOverlaps })); // it draws most fields only once
    return reports.get(key);
  };
  const inches = labelSize(size);
  const paper = {
    density: size.density,
    width: inchesToDots(inches.width, size.density),
    height: inchesToDots(inches.height, size.density),
  };
  let zpl = sent;
  let report = await inspect(zpl);
  const changes = [];
  const given = new Set(); // findings without a correction
  const nameOf = (each) => `${keyOf(each)} ${each.start}`;
  const drawn = new Map(); // what measure() has drawn
  let tries = 0;
  // With other prefixes, the offsets in the ZPL and those of its commands differ
  const canChange = new Prefixes().normalize(sent).zpl === sent;
  while (canChange && changes.length < MAX_CHANGES) {
    const open = report.findings.filter(
      (each) => each.severity !== 'info' && FIXES[each.id] && !given.has(nameOf(each))
    );
    // A field that stays cut off undoes all corrections below, and those of other fields cannot change that
    const edges = report.findings.filter(({ id }) => EDGE.test(id));
    if (edges.length && open.every(({ id }) => EDGE.test(id))) {
      if (edges.some((each) => given.has(nameOf(each))) || (await isTooWide(zpl, edges, paper, drawn))) break;
    }
    const [finding] = open;
    if (!finding) {
      if (withOverlaps) break;
      withOverlaps = true;
      report = await inspect(zpl);
      continue;
    }
    let found = null;
    let failed = 0;
    for await (const edits of FIXES[finding.id]({ zpl, finding, paper, drawn })) {
      if (++tries > MAX_TRIES || (FIXES[finding.id] === fixLayout && ++failed > MAX_FAILED)) break;
      const changed = apply(zpl, edits);
      if (!ENDS_FIELD.test(finding.id) && !CHANGES_DATA.test(finding.id) && contentOf(changed) !== contentOf(zpl))
        continue;
      const now = await inspect(changed);
      if (!isBetter(now, report)) continue;
      if (PLACES.test(finding.id) && (await covers(changed, zpl, { paper, drawn }))) continue;
      found = { changed, now };
      break;
    }
    if (!found) {
      given.add(nameOf(finding));
      continue;
    }
    changes.push({ id: finding.id, message: finding.message, ...compareLines(zpl, found.changed) });
    zpl = found.changed;
    report = found.now;
  }
  if (!withOverlaps) {
    withOverlaps = true;
    report = await inspect(zpl);
  }
  // Such as a text over another one, which can be meant
  const isPlaced = ({ id, severity }) => severity === 'info' || SAYS_NOTHING.test(id) || !PLACES.test(id);
  if (!report.findings.every(isPlaced))
    return { zpl: sent, changes: [], report: changes.length ? await inspect(sent) : report };
  return { zpl, changes, report };
}

/** What differs: { line, before, after }, with whole commands. */
function compareLines(before, after) {
  let start = 0;
  while (before[start] === after[start]) start++;
  let same = 0; // characters at the end
  while (same < Math.min(before.length, after.length) - start && before.at(-1 - same) === after.at(-1 - same)) same++;
  // What is added in front of a command belongs to the one before it, unless it is a command too
  const isAdded = /[\^~]/.test(before[start] ?? '') && !/[\^~]/.test(after[start] ?? '');
  start = Math.max(before.slice(0, isAdded ? start : start + 1).search(/[\^~][^^~]*$/), 0);
  const rest = before.slice(before.length - same);
  const next = rest.search(/[\^~\r\n]|$/);
  const end = same - next;
  return {
    line: before.slice(0, start).split('\n').length,
    before: before.slice(start, before.length - end).trim(),
    after: after.slice(start, after.length - end).trim(),
  };
}

module.exports = { fix };
