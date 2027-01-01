import { z } from 'zod';
import { describeCommands } from '../../../core/check/commands.js';
import { EMULATED, LIMITS } from '../../../core/check/emulation.js';
import { tokenize } from '../../../core/tokens.js';
import { EXAMPLES } from '../../../web/client/src/examples/index.js';

const MAX_NAMES = 10;
const MAX_FOUND = 20;

export const commands = describeCommands();
const examples = new Map(EXAMPLES.map((example) => [example.command, example]));

/** The names that can be meant: "^FO", "fo" and "^FO50,50" are ^FO, and "PS" is ^PS or ~PS. */
function namesFor(text) {
  const trimmed = text.trim();
  const written = /^[\^~]/.test(trimmed) ? [trimmed] : [`^${trimmed}`, `~${trimmed}`];
  return written.map((each) => tokenize(each)[0]?.name);
}

/** What the tool and the resources tell about one of them. */
export function describeCommand({ name, label, parameters }) {
  const { format = null, summary = null, zpl = null } = examples.get(name) ?? {};
  return {
    name,
    label,
    format,
    summary,
    parameters,
    example: zpl,
    emulated: EMULATED.has(name),
    limit: LIMITS[name] ?? null,
  };
}

/** Finds commands by what they are for. All words have to be in the name, the label or the summary. */
function search(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter(({ name, label }) => {
    const about = `${name} ${label ?? ''} ${examples.get(name)?.summary ?? ''}`.toLowerCase();
    return words.length > 0 && words.every((word) => about.includes(word));
  });
}

const describe = ({ commands: found, unknown, matches, matchCount }) =>
  [
    ...found.flatMap(({ name, label, format, summary, parameters, example, emulated, limit }) => [
      `${format ?? name}: ${summary ?? label ?? 'known only by its name'}`,
      ...parameters.map((parameter) => `- ${parameter.name}: ${parameter.expected}`),
      ...(emulated ? [] : ['The emulator ignores this command.']),
      ...(limit ? [`Limit of the emulator: ${limit}.`] : []),
      ...(example && example.length <= 200 ? [`Example: ${example.replace(/\n/g, '')}`] : []),
    ]),
    ...(unknown.length ? [`There is no command ${unknown.map((name) => JSON.stringify(name)).join(', ')}.`] : []),
    ...matches.map(({ name, label }) => `${name}: ${label ?? 'known only by its name'}`),
    ...(matchCount > matches.length ? [`${matchCount - matches.length} more match.`] : []),
    ...(found.length || unknown.length || matchCount ? [] : ['No command matches.']),
  ].join('\n');

export const commandReference = {
  name: 'get_command_reference',
  isStatic: true,
  title: 'Look up ZPL commands',
  description:
    'Tells what ZPL commands do: their parameters, an example, and whether the emulator carries them out. Give names, or words to search for.',
  input: z
    .strictObject({
      names: z
        .array(z.string().trim().min(1).max(50))
        .max(MAX_NAMES)
        .default([])
        .describe('Such as ^FO. Without ^ or ~, both are looked up'),
      search: z.string().trim().min(1).max(100).optional().describe('Such as "qr" or "default font"'),
    })
    .refine(({ names, search: text }) => names.length || text, 'Give names or search'),
  output: z.strictObject({
    commands: z.array(
      z.strictObject({
        name: z.string(),
        label: z.string().nullable(),
        format: z.string().nullable().describe('With its parameters'),
        summary: z.string().nullable(),
        parameters: z
          .array(z.strictObject({ name: z.string(), expected: z.string() }))
          .describe('In their order. Empty where the emulator does not check them'),
        example: z.string().nullable(),
        emulated: z.boolean().describe('False if the emulator knows it, but ignores it'),
        limit: z.string().nullable().describe('Where the emulator differs from a printer'),
      })
    ),
    unknown: z.array(z.string()).describe('The names that are no command'),
    matches: z.array(z.strictObject({ name: z.string(), label: z.string().nullable() })).describe('What was found'),
    matchCount: z.int(),
  }),
  run({ names, search: text }) {
    const wanted = names.map((name) => {
      const meant = namesFor(name);
      return { name, found: commands.filter((command) => meant.includes(command.name)) };
    });
    const found = new Set(wanted.flatMap((each) => each.found));
    const matches = text ? search(text) : [];
    const result = {
      commands: [...found].map(describeCommand),
      unknown: wanted.filter((each) => !each.found.length).map(({ name }) => name),
      matches: matches.slice(0, MAX_FOUND).map(({ name, label }) => ({ name, label })),
      matchCount: matches.length,
    };
    return { result, text: describe(result) };
  },
};
