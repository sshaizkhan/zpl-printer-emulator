// What the accuracy page compares: every label that the examples of the web app print, and more of each barcode
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { GROUPS } from '../../web/client/src/examples/index.js';
import { variantsOf } from './variants.mjs';

const { VirtualPrinter, defaults } = createRequire(import.meta.url)('../../core');

const NOT_COMPARED = { 'field-clock': 'It prints the current time.' };

/** Prints an example as the web app does. Resolves to the first label of each step: { name, say, zpl, image, paper } */
async function print({ id, steps, paper }) {
  const printer = new VirtualPrinter({ ...defaults, ...paper });
  const labels = new Map(); // by name, because a label can be printed again
  for (const { say, send } of steps) {
    const printed = [];
    const onLabel = (label) => printed.push(label);
    printer.on('label', onLabel);
    if (send) await printer.receive(send);
    await printer.printing;
    printer.off('label', onLabel);
    if (!printed.length) continue;
    // The zpl of a label also has the graphics and formats that it recalls, so it is complete without the printer
    const [{ zpl, image }] = printed;
    const name = `${id}-${createHash('sha256').update(zpl).digest('hex').slice(0, 8)}`;
    if (!labels.has(name)) labels.set(name, { name, say, zpl, image: Buffer.from(image), paper });
  }
  return [...labels.values()];
}

async function printAll(example) {
  const variants = variantsOf(example.id).map(({ say, zpl, paper }) =>
    print({ id: example.id, steps: [{ say, send: zpl }], paper })
  );
  return (await Promise.all([print(example), ...variants])).flat();
}

/** The groups of commands that print something, each with its commands and their labels */
export async function printCases() {
  const groups = GROUPS.filter(({ examples }) => examples.some(({ printsLabels }) => printsLabels));
  return Promise.all(
    groups.map(async ({ id, title, examples }) => ({
      id,
      title,
      commands: await Promise.all(
        examples.map(async (example) => {
          const reason = NOT_COMPARED[example.id];
          return { ...example, reason, labels: reason ? [] : await printAll(example) };
        })
      ),
    }))
  );
}
