/**
 * Labels with values that change, filled in as the designer of the web app does it. There are two kinds, which one
 * template can mix: placeholders such as {{name}}, and the numbered fields (^FN) of a stored format (^DF). The values of
 * the second kind have names such as ^FN1.
 */
import { z } from 'zod';
import { DELIMITERS, fillInWithOffsets, parse } from '../../../core/designer/parse.mjs';
import { placeholders } from '../../../core/designer/data.mjs';
import {
  checkable,
  formatOf,
  openSlot,
  printable,
  slotsOf,
  slotToken,
  waitingFormats,
} from '../../../core/designer/slots.mjs';
import { Prefixes } from '../../../core/prefixes.js';
import { tokenize } from '../../../core/tokens.js';

const MAX_PROBLEMS = 20;
const IS_DATA = /^(?:F[DV]|SN|FX)$/; // whose values are encoded, or only in a comment
const STARTS_COMMAND = /[\x02\x03]/; // STX and ETX are ^XA and ^XZ for a printer, also in data
const ENDS_PARAMETER = /[\^~,\r\n]/;

export const template = z
  .string()
  .describe('ZPL with placeholders such as {{name}}, or a stored format (^DF) with numbered fields (^FN)');

export const values = z
  .record(z.string(), z.string())
  .describe('By the names of inspect_template. Only text, so that zeros at the start stay');

/** What is wrong with the values, as { problems, problemCount }. */
export const problemList = {
  problems: z
    .array(z.strictObject({ name: z.string().nullable(), problem: z.enum(['missing', 'unsafe', 'extra', 'empty']) }))
    .describe('missing and unsafe: not filled in. extra: not used. empty: prints nothing there'),
  problemCount: z.int(),
};

/** A template as { zpl, toOriginal, variables, formats, unfilled }, where zpl has the usual prefixes. */
export function readTemplate(sent) {
  const { zpl, toOriginal } = new Prefixes().normalize(sent);
  const tokens = tokenize(zpl);
  const variables = new Map();
  const add = (name, source, prompt, { code, name: command }, start, end) => {
    const variable = variables.get(name) ?? { name, source, prompt, isParameter: false, places: [] };
    variable.prompt ||= prompt;
    variable.isParameter ||= source === 'placeholder' && !IS_DATA.test(code ?? '');
    variable.places.push({ command, start: toOriginal(start), end: toOriginal(end) });
    variables.set(name, variable);
  };

  let index = 0;
  for (const { 0: text, 1: name, index: start } of zpl.matchAll(placeholders(DELIMITERS))) {
    while (tokens[index].end <= start) index++;
    add(name, 'placeholder', null, tokens[index], start, start + text.length);
  }
  const labels = parse(zpl);
  const formats = waitingFormats(labels);
  const numbered = new Set(slotsOf(formats).map(({ number }) => number));
  for (const field of formats.flatMap(({ fields }) => fields)) {
    const slot = openSlot(field);
    if (!slot || !numbered.has(slot.number)) continue;
    const token = slotToken(field);
    add(`^FN${slot.number}`, 'numbered_field', slot.prompt || null, token, token.start, token.end);
  }
  const others = labels.filter((label) => !label.isStored).flatMap(({ fields }) => fields.filter(openSlot));
  return {
    zpl,
    toOriginal,
    variables: [...variables.values()],
    formats: formats.map(formatOf),
    unfilled: [...new Set(others.filter(({ slot }) => slot.source === null).map(({ slot }) => slot.number))],
  };
}

// The commands, without the ^FH that a value can need
const commandsOf = (zpl) =>
  tokenize(new Prefixes().normalize(zpl).zpl)
    .map(({ name }) => name)
    .filter((name) => name && name !== '^FH')
    .join(' ');

/** Compares values with what a template needs: { isValid, problems, problemCount }. */
export function checkValues({ zpl, variables }, given) {
  const found = [];
  const add = (name, problem) => found.push({ name, problem });
  const known = new Set(variables.map(({ name }) => name));
  for (const { name, isParameter } of variables) {
    if (!Object.hasOwn(given, name)) add(name, 'missing');
    else if (STARTS_COMMAND.test(given[name]) || (isParameter && ENDS_PARAMETER.test(given[name]))) add(name, 'unsafe');
  }
  // A value can also complete a command, as in ^F{{x}}
  if (!found.length && commandsOf(fillInWithOffsets(zpl, given).text) !== commandsOf(zpl)) add(null, 'unsafe');
  const isValid = !found.length;
  for (const { name } of variables) if (given[name] === '' && Object.hasOwn(given, name)) add(name, 'empty');
  for (const name of Object.keys(given)) if (!known.has(name)) add(name.slice(0, 100), 'extra');
  return { isValid, problems: found.slice(0, MAX_PROBLEMS), problemCount: found.length };
}

const NAMED = {
  missing: 'without a value',
  unsafe: 'with a value that would change commands',
  extra: 'not in the template',
  empty: 'empty',
};

/** The same as a text, or an empty one. */
export function describeProblems({ problems, problemCount }) {
  const parts = Object.entries(NAMED).flatMap(([problem, text]) => {
    const names = problems.filter((each) => each.problem === problem).map(({ name }) => name ?? 'a command');
    return names.length ? [`${text}: ${names.join(', ')}`] : [];
  });
  if (problemCount > problems.length) parts.push(`${problemCount - problems.length} more`);
  return parts.join('; ');
}

/** The ZPL to send for these values. It stores a format, and then prints it. */
export const populate = ({ zpl }, given) => printable(zpl, [given]);

/** The same as labels to check, as { text, toOriginal }, which finds the place in the template as it was sent. */
export function toCheck({ zpl, toOriginal }, given) {
  const filled = checkable(zpl, given);
  return { text: filled.text, toOriginal: (offset) => toOriginal(filled.toOriginal(offset)) };
}
