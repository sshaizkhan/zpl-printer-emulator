/**
 * Writes the ZPL of new labels from a short layout. An agent pays most for the text that it writes, and ZPL is about five
 * times as long as its layout. docs/layout.md describes the format, benchmark/README.md has numbers.
 */
import { z } from 'zod';
import { PAPER_TEXT, readPaper } from '../arguments.mjs';
import { ToolError } from '../errors.mjs';
import { createLabel } from '../files.mjs';
import { findSplit } from '../../../core/compose/parse.js';
import { parseCsv } from '../../../core/designer/csv.mjs';

const MAX_LEFT = 10; // findings in the answer. leftCount has all
const MAX_LABELS = 500;

const count = (number, name) => `${number} ${name}${number === 1 ? '' : 's'}`;

function readRows(data) {
  if (data === undefined) return undefined;
  const { columns, rows } = parseCsv(data);
  if (!rows.length) {
    throw new ToolError(
      'invalid_arguments',
      'data: it needs a line with the names of the columns, and one for each label'
    );
  }
  checkCount(rows.length);
  return rows.map((row) => Object.fromEntries(columns.map((name, i) => [name, row[i]])));
}

function checkCount(labels) {
  if (labels <= MAX_LABELS) return;
  throw new ToolError(
    'limit_exceeded',
    `There are ${labels} labels, and at most ${MAX_LABELS} are allowed in one call`
  );
}

function describe({ labels, unchecked, left, leftCount, zpl }, file, atRight) {
  const lines = [
    file === undefined ? `The ZPL has ${count(labels, 'label')}.` : `${file} is saved with ${count(labels, 'label')}.`,
  ];
  if (unchecked) lines.push(`There was no time to check the last ${unchecked}.`);
  if (!leftCount) {
    const others = unchecked ? ' of the others' : '';
    lines.push(`Everything${others} fits, and each barcode can be read, so nothing is left to do.`);
  }
  if (atRight.length) lines.push(`At the right: ${atRight.join(', ')}. Write &gt; if the > was meant to be printed.`);
  if (leftCount)
    lines.push(`Problems, ${leftCount} in all:`, ...left.map(({ label, message }) => `Label ${label}: ${message}`));
  return [lines.join(leftCount ? '\n' : ' '), ...(zpl === undefined ? [] : ['', zpl])].join('\n');
}

export const writeLabels = {
  name: 'write_labels',
  title: 'Write new labels',
  description: `Use this for every new label, with all labels of a file in one call, and do not write ZPL. It chooses sizes and positions, and reads each barcode from the print. So the file is ready then: do not check or change it. Each line of the layout is a row:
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
    left: z.array(z.strictObject({ label: z.int(), id: z.string(), message: z.string() })),
    leftCount: z.int(),
    zpl: z.string().optional(),
  }),
  async run({ file, layout, paper, font, data }, { printer }) {
    const rows = readRows(data);
    const label = file === undefined ? null : createLabel(file); // so that a wrong name is told before the work
    const { zpl, labels, findings, unchecked } = await printer.compose(layout, readPaper(paper), { least: font, rows });
    const result = {
      saved: !!label,
      labels,
      unchecked,
      left: findings.slice(0, MAX_LEFT).map(({ label: number, id, message }) => ({ label: number, id, message })),
      leftCount: findings.length,
      ...(label ? {} : { zpl }),
    };
    return { result, text: describe(result, file, findSplit(layout)), save: label && (() => label.save(zpl)) };
  },
};
