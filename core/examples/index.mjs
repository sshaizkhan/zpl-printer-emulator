import barcodes from './barcodes.mjs';
import barcodes2d from './barcodes-2d.mjs';
import postalBarcodes from './barcodes-postal.mjs';
import fields from './fields.mjs';
import formats from './formats.mjs';
import graphics, { storedGraphics } from './graphics.mjs';
import { PAPER } from './label.mjs';
import layout from './layout.mjs';
import printerCommands from './printer-commands.mjs';
import text from './text.mjs';

/**
 * An example that prints labels:
 * - format: the command with its parameters. parts explains them.
 * - steps: like those of the printer commands, but each usually changes one thing in the ZPL before it.
 *   labels is the number of labels that a step prints, if it is not one.
 * The editor starts with zpl, or else the first step. "Watch" uses small paper.
 */
const labels = (examples) =>
  examples.map((example) => ({ zpl: example.steps[0].send, ...example, paper: PAPER, printsLabels: true }));

/**
 * The examples of the commands. The web app, the MCP server and the VS Code extension show them, and docs/examples is
 * written from them, see scripts/examples.mjs.
 */
export const GROUPS = [
  { id: 'printer-commands', title: 'Printer commands', examples: printerCommands },
  { id: 'text', title: 'Text', examples: labels(text) },
  { id: 'fields', title: 'Fields', examples: labels(fields) },
  { id: 'barcodes-1d', title: '1D barcodes', examples: labels(barcodes) },
  { id: 'barcodes-2d', title: '2D and stacked barcodes', examples: labels(barcodes2d) },
  { id: 'barcodes-postal', title: 'Postal barcodes', examples: labels(postalBarcodes) },
  { id: 'graphics', title: 'Graphics', examples: labels(graphics) },
  { id: 'stored-graphics', title: 'Stored graphics', examples: labels(storedGraphics) },
  { id: 'formats', title: 'Stored formats and copies', examples: labels(formats) },
  { id: 'layout', title: 'Layout', examples: labels(layout) },
];

export const EXAMPLES = GROUPS.flatMap(({ examples }) => examples);
