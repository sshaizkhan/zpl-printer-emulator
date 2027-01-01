import { commandReference } from './command-reference.mjs';
import { compareLabels } from './compare-labels.mjs';
import { fixLabel, fixLabelWithImage } from './fix-label.mjs';
import { inspectLabel } from './inspect-label.mjs';
import { renderLabel } from './render-label.mjs';
import { scanBarcodes } from './scan-barcodes.mjs';
import { validateLabel } from './validate-label.mjs';
import { writeLabels } from './write-labels.mjs';

/**
 * The tools that the server always offers, and those that ZPL_MCP_ALL_TOOLS=true adds. An agent gets the definition of
 * each one in every request, which costs tokens and time, so only add one to the first list
 * if most labels need it. Each has a file of its own here, and is added to this list:
 *
 *   export const validateLabel = {
 *     name: 'validate_label',
 *     title: 'Check a label',
 *     description: '...',                             // the agent reads it
 *     input: z.strictObject({ zpl, paper }),          // see ../arguments.mjs
 *     output: z.strictObject({ verdict: z.string() }), // without contract, which the server adds
 *     async run({ zpl, paper }, { printer }) {        // in a thread that can be stopped
 *       return { result: { verdict }, text: '...', png }; // png is a Buffer, if there is an image
 *     },
 *   };
 *
 * printer has the functions of core within the limits, see ../printer.mjs. ../draw.mjs draws a label with them.
 * run() can throw a ToolError, whose message the agent reads. Any other error is an internal_error without details.
 * isStatic: true is for one that only has text of the server and takes no time. It runs without a printer, and does not
 * wait for the calls that draw. A tool that saves something returns save(), which is called once the answer is within
 * the limit. All but fix_label and write_labels only read: one that does not needs annotations of its own.
 */
export const usualTools = [fixLabel, writeLabels];
export const moreTools = [validateLabel, renderLabel, scanBarcodes, inspectLabel, commandReference, compareLabels];
/** The first list for a server with all tools */
export const usualToolsOfAll = [fixLabelWithImage, writeLabels];
export const tools = [...usualTools, ...moreTools];
