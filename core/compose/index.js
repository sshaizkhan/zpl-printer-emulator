/**
 * Writes the ZPL of labels from a short layout, see parse.js. It chooses all positions and sizes, so that whoever writes
 * the layout does not have to calculate. docs/layout.md describes the format.
 */
const { inchesToDots, labelSize } = require('../units');
const { arrange, chooseSizes } = require('./arrange');
const { measureBarcode } = require('./barcodes');
const { LayoutError, parseLayout } = require('./parse');

const MM = { 6: 6, 8: 8, 12: 11.8, 24: 23.6 }; // dots
const LEAST = 2; // mm, for a font without a smallest size
const TRIES = [1, 0.95, 0.9, 0.84]; // of the sizes, if the check finds that something does not fit

const PLACEHOLDER = /\{([^{}\n]+)\}/g;

/**
 * The labels of a layout, filled in with the rows of a table, which are [{ column: value }]. Labels without a {column}
 * are there once. Returns [{ blocks, group }]. Those of a group only differ in their data.
 */
function readLabels(layout, rows) {
  const parts = parseLayout(layout);
  if (!rows?.length) return parts.map((part, group) => ({ blocks: part.read(), group }));
  const names = new Map(Object.keys(rows[0]).map((name) => [name.trim().toLowerCase(), name]));
  const find = (name) => names.get(name.trim().toLowerCase());
  const labels = parts.flatMap((part, group) => {
    const inside = Array.from(part.text.matchAll(PLACEHOLDER), ([, name]) => name);
    const unknown = inside.find((name) => !find(name));
    if (unknown) throw new LayoutError(`There is no column for {${unknown}} in the data`);
    if (!inside.length) return [{ blocks: part.read(), group }];
    // A value is only a text, also if it has a | or a #
    return rows.map((row) => ({
      blocks: part.read((text) => text.replace(PLACEHOLDER, (_, name) => row[find(name)])),
      group,
      isFilled: true,
    }));
  });
  if (!labels.some(({ isFilled }) => isFilled)) {
    throw new LayoutError('There is data, but the layout has no {column} of it');
  }
  return labels;
}

const barcodesOf = (blocks) =>
  blocks.flatMap(({ rows = [], parts = [], blocks: inside = [] }) => [
    ...rows.flat(2).flatMap(({ barcode }) => (barcode ? [barcode] : [])),
    ...[...parts, inside].flatMap(barcodesOf),
  ]);

/**
 * paper as in offline.js. least: the smallest height of a font in dots. rows: see readLabels(). inspect(zpl) is used to check
 * each label, and seconds is how long it goes on with that. Resolves to { zpl, labels, findings, unchecked }. findings are
 * about what is still wrong, with the number of the label. unchecked is how many labels there was no time for.
 */
async function compose(layout, paper, { least, rows, inspect, seconds = Infinity } = {}) {
  const started = performance.now();
  const size = labelSize(paper);
  const density = Number(paper.density);
  const dots = { width: inchesToDots(size.width, density), height: inchesToDots(size.height, density) };
  const dot = MM[density] ?? density;
  const fixed = {
    paper: dots,
    dot,
    least: Math.ceil(Math.max(least ?? LEAST * dot, 10)),
    line: Math.max(Math.round(0.25 * dot), 2),
    margin: Math.round(clampMargin(Math.min(dots.width, dots.height) * 0.04, dot)),
  };

  const labels = readLabels(layout, rows);
  const sizesOf = new Map(); // by group, so that its labels look the same
  for (const [i, label] of labels.entries()) {
    const measured = new Map();
    for (const barcode of barcodesOf(label.blocks)) {
      try {
        measured.set(barcode, await measureBarcode(barcode));
      } catch (err) {
        throw new LayoutError(`Label ${i + 1}: ${err.message}`);
      }
    }
    label.fixed = { ...fixed, measured };
    const shared = sizesOf.get(label.group);
    label.sizes =
      shared && arrange(label.blocks, label.fixed, shared) ? shared : chooseSizes(label.blocks, label.fixed);
    if (!label.sizes) {
      const reason = `a font of ${fixed.least} dots and barcodes that can be read`;
      throw new LayoutError(`Label ${i + 1}: there is no room for all of it with ${reason}`);
    }
    sizesOf.set(label.group, label.sizes);
  }
  for (const label of labels) {
    const shared = sizesOf.get(label.group); // of the last one that needed smaller sizes
    if (arrange(label.blocks, label.fixed, shared)) label.sizes = shared;
  }

  const written = [];
  const findings = [];
  let unchecked = 0;
  for (const [i, { blocks, fixed: own, sizes }] of labels.entries()) {
    let best = null;
    const isChecked = inspect && performance.now() - started < seconds * 1000;
    if (inspect && !isChecked) unchecked++;
    for (const factor of TRIES) {
      const scaled = { ...sizes, unit: Math.max(sizes.unit * factor, own.least), bars: sizes.bars * factor };
      const arranged = arrange(blocks, own, scaled);
      if (!arranged) continue;
      const head = `^XA^CI28^PW${dots.width}^LL${dots.height}^LH0,0`;
      const zpl = [head, ...arranged.fields, '^XZ'].join('\n');
      const found = isChecked ? (await inspect(zpl)).filter(({ severity }) => severity !== 'info') : [];
      if (!best || found.length < best.found.length) best = { zpl, found };
      if (!found.length) break;
    }
    written.push(best.zpl);
    findings.push(...best.found.map((finding) => ({ label: i + 1, ...finding })));
  }
  return { zpl: `${written.join('\n')}\n`, labels: labels.length, findings, unchecked };
}

const clampMargin = (margin, dot) => Math.min(Math.max(margin, 1.5 * dot), 4 * dot);

module.exports = { LayoutError, compose };
