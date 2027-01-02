/**
 * Writes the ZPL of new labels from a short layout. An agent pays most for the text that it writes, and ZPL is about five
 * times as long as its layout. docs/layout.md describes the format, benchmark/README.md has numbers.
 */
import { z } from 'zod';
import { PAPER_TEXT, readPaper } from '../arguments.mjs';
import { ToolError } from '../errors.mjs';
import { createLabel } from '../files.mjs';
import { LayoutError, checkColumns } from '../../../core/compose/index.js';
import { findSizes, findSplit } from '../../../core/compose/parse.js';
import { CsvError, findTableEnd, parseCsv } from '../../../core/designer/csv.mjs';

const MAX_LEFT = 10; // findings in the answer, and as many that were not checked. The counts have all
const MAX_LABELS = 500;

const count = (number, name) => `${number} ${name}${number === 1 ? '' : 's'}`;

/** The rows of the CSV, as [{ column: value }]. What could print a wrong value is refused, because nobody looks at them. */
function readRows(data) {
  const refuse = (message) => new ToolError('invalid_arguments', `data: ${message}`);
  try {
    const { columns, rows } = parseCsv(data, { isStrict: true });
    if (!rows.length) throw refuse('it needs a line with the names of the columns, and one for each label');
    checkColumns(columns); // an object can only have one value for a name
    return rows.map((row) => Object.fromEntries(columns.map((name, i) => [name, row[i]])));
  } catch (err) {
    if (err instanceof CsvError || err instanceof LayoutError) throw refuse(err.message);
    throw err;
  }
}

function describe({ labels, unchecked, skipped, skippedCount, left, leftCount, zpl }, file, atRight, sizes) {
  const lines = [
    file === undefined ? `The ZPL has ${count(labels, 'label')}.` : `${file} is saved with ${count(labels, 'label')}.`,
  ];
  if (unchecked) {
    const range = unchecked === 1 ? `Label ${labels} is` : `Labels ${labels - unchecked + 1} to ${labels} are`;
    const them = unchecked === 1 ? 'it' : 'them';
    lines.push(`${range} not checked, because there was no time. To check ${them}, write ${them} to another file.`);
  } else if (!leftCount && !skippedCount) {
    lines.push(
      'Everything fits, all sizes are as the layout asks, and each barcode can be read. Nothing is left to do or to look at.'
    );
  }
  if (atRight.length) lines.push(`At the right: ${atRight.join(', ')}. Write &gt; if the > was meant to be printed.`);
  if (sizes.length) lines.push(`Sizes of black bars: ${sizes.join(', ')}. Write ! 20mm if it was meant to be printed.`);
  const tell = ({ label, message }) => `Label ${label}: ${message}`;
  if (leftCount) lines.push(`Problems, ${leftCount} in all:`, ...left.map(tell));
  if (skippedCount) {
    const what = { layout: 'whether all of it fits', scan: 'whether its barcodes can be read' };
    const parts = skipped.map(({ label, check, message }) => tell({ label, message: `${what[check]}. ${message}` }));
    lines.push(`Not checked, ${skippedCount} in all:`, ...parts);
  }
  return [lines.join(leftCount || skippedCount ? '\n' : ' '), ...(zpl === undefined ? [] : ['', zpl])].join('\n');
}

export const writeLabels = {
  name: 'write_labels',
  title: 'Write new labels',
  description: `Use this for new labels, with all labels of a file in one call. Do not write ZPL. It chooses sizes and places, and checks each barcode. If nothing is left to do, the file is ready: do not read or change it. Each line is a row:
# largest text, then ##, ###, no mark, ~ small. #12mm: this high, #max: as large as it fits
a | > b: cells, > right, ^ centered, <br> new line in a cell
| a | b |: table. Empty cells: to write in. | ! a |: black cell
Name ____: line to write on
[ ] text: box to tick, - text: small black square
! text: white on a black bar. !20mm or !25% # text: its height, !40x40mm: a square, !max: height of its column
---: line, ***: thick line, _: free space
[code128 A1]: barcode, [code128:20mm A1]: 20 mm high. Or gs1-128 (with brackets), code39, code93, ean13, ean8, upca, itf14, itf, qr, datamatrix, aztec, pdf417. [code128 bare A1]: no text below
{, | and } on own lines: rows side by side, || with a line, { 2:1 sets widths
[ and ] likewise: a box, [[ ]] thick
===: next label. @sideways as first line turns it
@data: CSV below it gives a label per row, {column} is its value. A box without one is left out`,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  // Most of it is in docs/mcp-contracts.md, because the agent pays for each word in every request
  input: z.strictObject({
    file: z.string().optional(),
    layout: z.string(),
    paper: PAPER_TEXT,
    font: z.number().positive().optional().describe('Least height in dots'),
  }),
  output: z.strictObject({
    saved: z.boolean(),
    labels: z.int(),
    unchecked: z.int(),
    skipped: z.array(z.strictObject({ label: z.int(), check: z.string(), reason: z.string(), message: z.string() })),
    skippedCount: z.int(),
    left: z.array(z.strictObject({ label: z.int(), id: z.string(), message: z.string() })),
    leftCount: z.int(),
    zpl: z.string().optional(),
  }),
  async run({ file, layout, paper, font }, { printer }) {
    const label = file === undefined ? null : createLabel(file); // so that a wrong name is told before the work
    const options = { least: font, readRows, findTableEnd, most: MAX_LABELS };
    const { zpl, labels, findings, skipped, unchecked } = await printer.compose(layout, readPaper(paper), options);
    const result = {
      saved: !!label,
      labels,
      unchecked,
      skipped: skipped.slice(0, MAX_LEFT),
      skippedCount: skipped.length,
      left: findings.slice(0, MAX_LEFT).map(({ label: number, id, message }) => ({ label: number, id, message })),
      leftCount: findings.length,
      ...(label ? {} : { zpl }),
    };
    return {
      result,
      text: describe(result, file, findSplit(layout, findTableEnd), findSizes(layout, findTableEnd)),
      save: label && (() => label.save(zpl)),
    };
  },
};
