import { z } from 'zod';
import { readTemplate, template } from './template.mjs';

const MAX_VARIABLES = 100;
const MAX_PLACES = 20; // of one variable
const MAX_LINES = 20; // of the text. The structured result has all

function describe({ kind, variables, variableCount, formats, unfilled }) {
  const lines = variables.slice(0, MAX_LINES).map(({ name, prompt, places, placeCount }) => {
    const first = places.map(({ command, start, end }) => `${command ?? 'text'} at ${start}-${end}`).slice(0, 3);
    return `${name}${prompt ? ` ${JSON.stringify(prompt.slice(0, 40))}` : ''}, ${placeCount}x: ${first.join(', ')}`;
  });
  const left = variableCount - lines.length;
  return [
    `Kind: ${kind}. ${variableCount} variable${variableCount === 1 ? '' : 's'}.`,
    ...lines,
    ...(left > 0 ? [`${left} more are not in this text.`] : []),
    ...(formats.length ? [`Stored formats: ${formats.join(', ')}.`] : []),
    ...(unfilled.length ? [`Not in a stored format, so they stay empty: ^FN${unfilled.join(', ^FN')}.`] : []),
  ].join('\n');
}

export const inspectTemplate = {
  name: 'inspect_template',
  title: 'List the variables of a template',
  description: 'Lists the variables of a label template, with each place where they are used.',
  input: z.strictObject({ template }),
  output: z.strictObject({
    kind: z.enum(['placeholders', 'stored_format', 'mixed', 'none']),
    variables: z.array(
      z.strictObject({
        name: z.string().describe('The name for its value'),
        source: z.enum(['placeholder', 'numbered_field']),
        prompt: z.string().nullable().describe('That of ^FN'),
        isParameter: z.boolean().describe('Also used outside of field data, so its value cannot have a comma'),
        places: z.array(z.strictObject({ command: z.string().nullable(), start: z.int(), end: z.int() })),
        placeCount: z.int(),
      })
    ),
    variableCount: z.int(),
    formats: z.array(z.string()).describe('The stored formats that are filled in'),
    unfilled: z.array(z.int()).describe('Numbers of ^FN without data outside of a stored format'),
  }),
  run({ template: sent }) {
    const { variables, formats, unfilled } = readTemplate(sent);
    const [hasPlaceholders, hasNumbers] = ['placeholder', 'numbered_field'].map((kind) =>
      variables.some(({ source }) => source === kind)
    );
    const single = hasNumbers ? 'stored_format' : 'none';
    const withPlaceholders = hasNumbers ? 'mixed' : 'placeholders';
    const result = {
      kind: hasPlaceholders ? withPlaceholders : single,
      variables: variables.slice(0, MAX_VARIABLES).map(({ places, ...variable }) => ({
        ...variable,
        places: places.slice(0, MAX_PLACES),
        placeCount: places.length,
      })),
      variableCount: variables.length,
      formats,
      unfilled,
    };
    return { result, text: describe(result) };
  },
};
