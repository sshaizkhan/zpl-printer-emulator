/**
 * Writes the ZPL of labels from a short layout. It chooses all positions and sizes, so that whoever writes the layout does
 * not have to calculate. docs/layout.md describes the format. Each step only knows what the one before it returns:
 *
 *   parse.js    what each part of the layout is, such as a text or a barcode
 *   bind.js     the values of a table in these parts, and how many labels there are
 *   arrange.js  places and sizes, and the ZPL of them
 *   verify.js   what is wrong with the printed label, and what was not checked
 */
const { inchesToDots, labelSize } = require('../units');
const { arrange, chooseSizes } = require('./arrange');
const { measureBarcode } = require('./barcodes');
const { TooManyLabels, bindLayout, checkColumns, linesOf, refuse, refuseBlank } = require('./bind');
const { LayoutError } = require('./parse');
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

/** Chooses the sizes of each label, the same for those of a group if that is possible. Returns [{ blocks, fixed, sizes }] */
async function sizeLabels(labels, fixed) {
  const sizesOf = new Map(); // by group
  const sized = [];
  for (const [i, label] of labels.entries()) {
    const { blocks, group } = label;
    const measured = new Map();
    for (const { barcode } of linesOf(blocks)) {
      if (!barcode) continue;
      try {
        measured.set(barcode, await measureBarcode(barcode));
      } catch (err) {
        refuse(label, i + 1, err.message);
      }
    }
    const own = { ...fixed, measured };
    const shared = sizesOf.get(group);
    const sizes = shared && arrange(blocks, own, shared) ? shared : chooseSizes(blocks, own);
    if (!sizes) {
      const reason = `a font of ${fixed.least} dots and barcodes that can be read`;
      refuse(label, i + 1, `there is no room for all of it with ${reason}`);
    }
    sizesOf.set(group, sizes);
    sized.push({ blocks, fixed: own, sizes, group });
  }
  for (const each of sized) {
    const shared = sizesOf.get(each.group); // of the last one that needed smaller sizes
    if (arrange(each.blocks, each.fixed, shared)) each.sizes = shared;
  }
  return sized;
}

/** The ZPL of a label with its sizes, and then with smaller ones */
function* writeLabel({ blocks, fixed, sizes }) {
  const { paper, least } = fixed;
  for (const factor of TRIES) {
    const scaled = { ...sizes, unit: Math.max(sizes.unit * factor, least), bars: sizes.bars * factor };
    const arranged = arrange(blocks, fixed, scaled);
    if (arranged) yield [`^XA^CI28^PW${paper.width}^LL${paper.height}^LH0,0`, ...arranged.fields, '^XZ'].join('\n');
  }
}

/**
 * paper as in offline.js. least: the smallest height of a font in dots. rows, readRows and most: see bindLayout(). inspect(zpl) is
 * used to check each label, see verify.js, and seconds is how long it goes on with that. Resolves to:
 * - zpl, and labels, which is how many it has
 * - findings: what is still wrong, with the number of the label
 * - skipped: [{ label, check, reason, message }], the parts of the check that did not run for a label
 * - unchecked: how many labels at the end there was no time for
 */
async function compose(layout, paper, { least, rows, readRows, most, inspect, seconds = Infinity } = {}) {
  const verifier = new Verifier(inspect, seconds);
  const labels = bindLayout(layout, rows, { most, readRows });
  const sized = await sizeLabels(labels, readPaper(paper, least));

  const written = [];
  const findings = [];
  const skipped = [];
  let unchecked = 0;
  for (const [i, label] of sized.entries()) {
    let best = null;
    const isChecked = verifier.hasTime;
    if (inspect && !isChecked) unchecked++;
    for (const zpl of writeLabel(label)) {
      const report = isChecked ? await verifier.verify(zpl) : { findings: [], skipped: [], isPrinted: true };
      if (!report.isPrinted) refuseBlank(labels[i], i + 1);
      if (!best || report.findings.length < best.report.findings.length) best = { zpl, report };
      if (!report.findings.length) break;
    }
    written.push(best.zpl);
    findings.push(...best.report.findings.map((finding) => ({ label: i + 1, ...finding })));
    skipped.push(...best.report.skipped.map((part) => ({ label: i + 1, ...part })));
  }
  return { zpl: `${written.join('\n')}\n`, labels: labels.length, findings, skipped, unchecked };
}

module.exports = { LayoutError, TooManyLabels, checkColumns, compose };
