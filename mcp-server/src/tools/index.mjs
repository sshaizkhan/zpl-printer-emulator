/**
 * The tools that the server offers. Each has a file of its own here, and is added to this list:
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
 * printer has check(), listLabels() and printLabel() within the limits, see ../printer.mjs, and readLabel() of core.
 * run() can throw a ToolError, whose message the agent reads. Any other error is an internal_error without details.
 * All tools only read: one that does not needs annotations of its own.
 */
export const tools = [];
