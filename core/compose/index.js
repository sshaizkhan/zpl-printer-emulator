/**
 * Writes the ZPL of labels from a short layout. It chooses all positions and sizes, so that whoever writes the layout does
 * not have to calculate. docs/layout.md describes the format. Each step only knows what the one before it returns:
 *
 *   parse.js    what each part of the layout is, such as a text or a barcode
 *   bind.js     the values of a table in these parts, and how many labels there are
 *   arrange.js  places and sizes, and the ZPL of them
 *   turn.js     the same for a label that is printed sideways
 *   verify.js   what is wrong with the printed label, and what was not checked
 */
const { inchesToDots, labelSize } = require('../units');
const { arrange, chooseSizes, findLack } = require('./arrange');
const { measureBarcode } = require('./barcodes');
const { TooManyLabels, bindLayout, checkColumns, linesOf, mapLines, refuse, refuseBlank } = require('./bind');
const { LayoutError } = require('./parse');
const { turnField } = require('./turn');
const { Verifier } = require('./verify');

const MM = { 6: 6, 8: 8, 12: 11.8, 24: 23.6 }; // dots
const LEAST = 2; // mm, for a font without a smallest size
const TRIES = [1, 0.95, 0.9, 0.84]; // of the sizes, if the check finds that something does not fit

const clampMargin = (margin, dot) => Math.min(Math.max(margin, 1.5 * dot), 4 * dot);

/** What all labels have in common: the paper, the smallest font and the margin, in dots */
function readPaper(paper, least) {
  const size = labelSize(paper);
  const density = Number(paper.density);
  const dots = { width: inchesToDots(size.width, density), height: inchesToDots(size.height, density) };
  const dot = MM[density] ?? density;
  return {
    paper: dots,
    dot,
    least: Math.ceil(Math.max(least ?? LEAST * dot, 10)),
    line: Math.max(Math.round(0.25 * dot), 2),
    margin: Math.round(clampMargin(Math.min(dots.width, dots.height) * 0.04, dot)),
  };
}

/** The sizes of all barcodes, by barcode */
async function measureAll(labels) {
  const measured = new Map();
  for (const [i, label] of labels.entries()) {
    for (const { barcode } of linesOf(label.blocks)) {
      if (!barcode) continue;
      try {
        measured.set(barcode, await measureBarcode(barcode));
      } catch (err) {
        refuse(label, i + 1, err.message);
      }
    }
  }
  return measured;
}

/** Tells what is too much, and which labels are right, so that nobody has to try them one by one */
function refuseFull(labels, tooFull, fixed) {
  const [first] = tooFull;
  const lack = findLack(labels[first].blocks, fixed);
  const how = lack > 0 ? `It is ${lack} dots too high` : 'A word or barcode is too wide for its column';
  const numbers = tooFull.slice(1, 11).map((i) => i + 1);
  const others = numbers.length ? ` Labels with the same problem: ${numbers.join(', ')}.` : '';
  const right = labels.length > tooFull.length ? ' The other labels fit.' : '';
  const reason = `there is no room for all of it with a font of ${fixed.least} dots and barcodes that can be read`;
  refuse(labels[first], first + 1, `${reason}. ${how}.${others}${right}`);
}

/** The blocks without the texts of the other labels of their design, so that they only need room for their own */
const aloneOf = (blocks) => mapLines(blocks, ({ twins: _, ...line }) => line);

/**
 * Chooses the sizes of each label. Those of a group have the same sizes and places, if there is room for the longest
 * values that way. Returns [{ blocks, fixed, sizes }]
 */
async function sizeLabels(labels, common) {
  const upright = { ...common, measured: await measureAll(labels) };
  const { width, height } = common.paper;
  const turned = { ...upright, paper: { width: height, height: width }, turn: width };
  const sizesOf = new Map(); // by group
  const grownOf = new Map(); // the same, see arrange()
  const tooFull = [];
  const sized = labels.map((label, i) => {
    const { blocks, group, isSideways } = label;
    const fixed = isSideways ? turned : upright;
    if (!sizesOf.has(group)) sizesOf.set(group, chooseSizes(blocks, fixed));
    const shared = sizesOf.get(group);
    if (!grownOf.has(group)) grownOf.set(group, new Map());
    const grown = grownOf.get(group);
    if (shared && arrange(blocks, fixed, shared, grown)) return { blocks, fixed, sizes: shared, grown };
    const own = aloneOf(blocks);
    const sizes = chooseSizes(own, fixed);
    if (!sizes) tooFull.push(i);
    return { blocks: own, fixed, sizes };
  });
  if (tooFull.length) refuseFull(labels, tooFull, labels[tooFull[0]].isSideways ? turned : upright);
  return sized;
}

const inMm = (size) => `${Number(size.toFixed(1))} mm`;

/** What has another size than the one in mm, as findings */
const tellSizes = (notes) =>
  notes.map(({ name, side, wanted, got }) => {
    const what = name === '!' ? 'The black bar' : name;
    const message =
      got > wanted
        ? `${what} is ${inMm(got)} ${side}, not ${inMm(wanted)}, because ${name === '!' ? 'what is in it needs that' : 'a smaller one would be hard to read'}.`
        : `${what} is only ${inMm(got)} ${side}, not ${inMm(wanted)}. There is no room for more.`;
    return { id: 'size_not_possible', severity: 'warning', message };
  });

/** The ZPL of a label with its sizes, and then with smaller ones, as { zpl, notes } */
function* writeLabel({ blocks, fixed, sizes, grown }) {
  const { least, turn } = fixed;
  const paper = turn ? { width: fixed.paper.height, height: fixed.paper.width } : fixed.paper;
  for (const factor of TRIES) {
    const scaled = { ...sizes, unit: Math.max(sizes.unit * factor, least), bars: sizes.bars * factor };
    if (sizes.given) scaled.given = sizes.given * factor;
    const arranged = arrange(blocks, fixed, scaled, grown);
    const fields = turn ? arranged?.fields.map((field) => turnField(field, turn)) : arranged?.fields;
    if (!fields) continue;
    const zpl = [`^XA^CI28^PW${paper.width}^LL${paper.height}^LH0,0`, ...fields, '^XZ'].join('\n');
    yield { zpl, notes: tellSizes(arranged.notes) };
  }
}

/**
 * paper as in offline.js. least: the smallest height of a font in dots. rows, readRows, findTableEnd and most: see
 * bindLayout(). inspect(zpl) is used to check each label, see verify.js, and seconds is how long it goes on with that.
 * Resolves to:
 * - zpl, and labels, which is how many it has
 * - findings: what is still wrong, with the number of the label
 * - skipped: [{ label, check, reason, message }], the parts of the check that did not run for a label
 * - unchecked: how many labels at the end there was no time for
 */
async function compose(layout, paper, { least, rows, readRows, findTableEnd, most, inspect, seconds = Infinity } = {}) {
  const verifier = new Verifier(inspect, seconds);
  const labels = bindLayout(layout, rows, { most, readRows, findTableEnd });
  const sized = await sizeLabels(labels, readPaper(paper, least));

  const written = [];
  const findings = [];
  const skipped = [];
  let unchecked = 0;
  for (const [i, label] of sized.entries()) {
    let best = null;
    const isChecked = verifier.hasTime;
    if (inspect && !isChecked) unchecked++;
    for (const { zpl, notes } of writeLabel(label)) {
      const report = isChecked ? await verifier.verify(zpl) : { findings: [], skipped: [], isPrinted: true };
      if (!report.isPrinted) refuseBlank(labels[i], i + 1);
      if (!best || report.findings.length < best.report.findings.length) best = { zpl, report, notes };
      if (!report.findings.length) break;
    }
    written.push(best.zpl);
    findings.push(...[...best.report.findings, ...best.notes].map((finding) => ({ label: i + 1, ...finding })));
    skipped.push(...best.report.skipped.map((part) => ({ label: i + 1, ...part })));
  }
  return { zpl: `${written.join('\n')}\n`, labels: labels.length, findings, skipped, unchecked };
}

module.exports = { LayoutError, TooManyLabels, checkColumns, compose };
