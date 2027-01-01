import { z } from 'zod';
import { checkValues, describeProblems, populate, problemList, readTemplate, template, values } from './template.mjs';

export const populateTemplate = {
  name: 'populate_template',
  title: 'Fill in a template',
  description:
    'Returns the ZPL of a label template with the values of one label. They are printed as they are, and cannot start commands. Does not check the label.',
  input: z.strictObject({ template, values }),
  output: z.strictObject({
    status: z.enum(['populated', 'invalid']),
    zpl: z.string().nullable(),
    ...problemList,
  }),
  run({ template: sent, values: given }) {
    const read = readTemplate(sent);
    const { isValid, ...problems } = checkValues(read, given);
    const result = {
      status: isValid ? 'populated' : 'invalid',
      zpl: isValid ? populate(read, given) : null,
      ...problems,
    };
    const about = describeProblems(problems);
    const text = [`Status: ${result.status}.${about ? ` Values ${about}.` : ''}`, ...(isValid ? [result.zpl] : [])];
    return { result, text: text.join('\n') };
  },
};
