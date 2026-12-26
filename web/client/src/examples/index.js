import printerCommands from './printer-commands.js';

/** The examples of the web app. docs/examples.md is written from them too, see scripts/examples.mjs. */
export const GROUPS = [{ title: 'Printer commands', examples: printerCommands }];

export const EXAMPLES = GROUPS.flatMap(({ examples }) => examples);

/** How long a step stays on the screen, in ms: long enough to read it. */
export const readingTime = ({ say }) => Math.max(3200, 1200 + say.length * 50);
