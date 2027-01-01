/**
 * Writes the ZPL of new labels from a short layout. An agent pays most for the text that it writes, and ZPL is about five
 * times as long as its layout. docs/layout.md describes the format, benchmark/README.md has numbers.
 */
import { z } from 'zod';
import { PAPER_TEXT, readPaper } from '../arguments.mjs';
import { ToolError } from '../errors.mjs';
import { createLabel } from '../files.mjs';
import { LayoutError, checkColumns } from '../../../core/compose/index.js';
import { findSplit } from '../../../core/compose/parse.js';
import { CsvError, parseCsv } from '../../../core/designer/csv.mjs';

const MAX_LEFT = 10; // findings in the answer, and as many that were not checked. The counts have all
const MAX_LABELS = 500;

const count = (number, name) => `${number} ${name}${number === 1 ? '' : 's'}`;

/** The rows of the CSV, as [{ column: value }]. What could print a wrong value is refused, because nobody looks at them. */
function readRows(data) {
  if (data === undefined) return undefined;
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

function describe({ labels, unchecked, skipped, skippedCount, left, leftCount, zpl }, file, atRight) {
  const lines = [
    file === undefined ? `The ZPL has ${count(labels, 'label')}.` : `${file} is saved with ${count(labels, 'label')}.`,
  ];
  if (unchecked) lines.push(`There was no time to check the last ${unchecked}.`);
  if (!leftCount && !skippedCount) {
    const others = unchecked ? ' of the others' : '';
    const isChecked = unchecked < labels;
    if (isChecked) lines.push(`Everything${others} fits, and each barcode can be read, so nothing is left to do.`);
  }
  if (atRight.length) lines.push(`At the right: ${atRight.join(', ')}. Write &gt; if the > was meant to be printed.`);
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
  description: `Use this for every new label, with all labels of a file in one call, and do not write ZPL. It chooses sizes and positions, and reads each barcode from the print. If the answer tells no problem, do not check or change the file. Each line of the layout is a row:
# largest text, then ##, ### and no mark
a | > b: cells, > is right, ^ centered, <br> a new line in a cell
| a | b |: a table with lines. Empty rows are for writing by hand
! text: white on a black bar
---: a line, ***: a thick one, _: free space
[code128 A1]: a barcode, also gs1-128 (with brackets), code39, code93, ean13, ean8, upca, itf14, itf, qr, datamatrix, aztec, pdf417. [code128 bare A1] has no text below
{, | and } on lines of their own: the rows between them stand side by side
[ and ] on lines of their own: a box around rows, [[ and ]] a thick one
===: the next label`,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  // Most of it is in docs/mcp-contracts.md, because the agent pays for each word in every request
  input: z.strictObject({
    file: z.string().optional(),
    layout: z.string(),
    paper: PAPER_TEXT,
    font: z.number().positive().optional().describe('Least height in dots'),
    data: z.string().optional().describe('CSV with a label per row. {column} in the layout is its value'),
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
  async run({ file, layout, paper, font, data }, { printer }) {
    const rows = readRows(data);
    const label = file === undefined ? null : createLabel(file); // so that a wrong name is told before the work
    const options = { least: font, rows, most: MAX_LABELS };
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
    return { result, text: describe(result, file, findSplit(layout)), save: label && (() => label.save(zpl)) };
  },
};
