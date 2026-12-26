import barcodes from './barcodes.js';
import barcodes2d from './barcodes-2d.js';
import postalBarcodes from './barcodes-postal.js';
import fields from './fields.js';
import formats from './formats.js';
import graphics, { storedGraphics } from './graphics.js';
import { PAPER } from './label.js';
import layout from './layout.js';
import printerCommands from './printer-commands.js';
import text from './text.js';

/**
 * An example that prints labels:
 * - format: the command with its parameters. parts explains them.
 * - steps: like those of the printer commands, but each usually changes one thing in the ZPL before it.
 *   labels is the number of labels that a step prints, if it is not one.
 * The editor starts with zpl, or else the first step. "Watch" uses small paper.
 */
const labels = (examples) =>
  examples.map((example) => ({ zpl: example.steps[0].send, ...example, paper: PAPER, printsLabels: true }));

/** The examples of the web app. docs/examples is written from them too, see scripts/examples.mjs. */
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

/** How long a step stays on the screen, in ms: long enough to read it, and to look at the label. */
export const readingTime = ({ say, printsLabels }) => Math.max(printsLabels ? 4000 : 3200, 1200 + say.length * 50);
