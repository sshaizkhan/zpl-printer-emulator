/** Tools for the tests, in place of src/tools/index.mjs. */
import { z } from 'zod';
import { paper, zpl } from '../src/arguments.mjs';

const whole = z.number().int();

export const usualTools = [
  {
    name: 'test_static',
    description: 'Only has text that is in the server, so it does not wait for a thread',
    isStatic: true,
    input: z.strictObject({ characters: whole.default(1) }),
    output: z.strictObject({}),
    run: ({ characters }) => ({ result: {}, text: 'x'.repeat(characters) }),
  },
  {
    name: 'test_draw',
    description: 'Draws the first label',
    input: z.strictObject({ zpl, paper }),
    output: z.strictObject({ labels: whole }),
    async run(args, { printer }) {
      const { labels } = await printer.listLabels(args.zpl, args.paper);
      const { label } = await printer.printLabel(labels[0], args.paper);
      return { result: { labels: labels.length }, text: 'Drawn', png: label.image };
    },
  },
  {
    name: 'test_check',
    description: 'Checks the labels',
    input: z.strictObject({ zpl, paper }),
    output: z.strictObject({ findings: whole }),
    async run(args, { printer }) {
      const findings = await printer.check(args.zpl, args.paper);
      return { result: { findings: findings.length }, text: 'Checked' };
    },
  },
  {
    name: 'test_text',
    description: 'Answers with so many characters',
    input: z.strictObject({ characters: whole }),
    output: z.strictObject({}),
    run: ({ characters }) => ({ result: {}, text: 'x'.repeat(characters) }),
  },
  {
    name: 'test_work',
    description: 'Works without a pause, or forever',
    input: z.strictObject({ ms: whole.optional() }),
    output: z.strictObject({}),
    run({ ms = Infinity }) {
      for (const end = Date.now() + ms; Date.now() < end;);
      return { result: {}, text: 'Done' };
    },
  },
  {
    name: 'test_memory',
    description: 'Uses all memory',
    input: z.strictObject({}),
    output: z.strictObject({}),
    run() {
      for (const kept = []; ;) kept.push(Array.from({ length: 1e5 }, (_, i) => ({ i })));
    },
  },
  {
    name: 'test_fail',
    description: 'Fails, and writes the ZPL everywhere',
    input: z.strictObject({ zpl }),
    output: z.strictObject({}),
    run(args) {
      console.log(args.zpl);
      console.error(args.zpl);
      throw new Error(`Cannot handle\n${args.zpl}`);
    },
  },
];
export const usualToolsOfAll = usualTools;
export const moreTools = [];
export const tools = usualTools;
