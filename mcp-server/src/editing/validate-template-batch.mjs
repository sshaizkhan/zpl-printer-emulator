import { z } from 'zod';
import { paper } from '../arguments.mjs';
import { ToolError } from '../errors.mjs';
import { COUNTS, judge, place, SEVERITY } from '../tools/validate-label.mjs';
import { checkValues, describeProblems, problemList, readTemplate, template, toCheck, values } from './template.mjs';

const MAX_ROWS = 100;
const MAX_LISTED = 5; // findings, and parts that were not checked, of one row
const MAX_LINES = 10; // rows in the text. The structured result has all
const MAX_NAME = 40; // characters of an ID in the text
const MAX_MESSAGE = 100; // characters of a finding in the text
const VERDICTS = ['clean', 'warnings', 'errors', 'incomplete', 'invalid', 'failed'];

const shorten = (text, length) => (text.length > length ? `${text.slice(0, length)}...` : text);

/** The places of findings in the template. */
function locate(list, text, toOriginal) {
  return list.slice(0, MAX_LISTED).map((part) => {
    const [start, end] = [toOriginal(part.start), toOriginal(part.end)];
    const before = text.slice(0, start);
    return { ...part, start, end, line: before.split('\n').length, column: start - before.lastIndexOf('\n') };
  });
}

/** Checks one row with a printer of its own. */
async function checkRow(read, sent, { values: given, id = null }, { paper: size, printer }) {
  const { isValid, ...problems } = checkValues(read, given);
  const row = {
    id,
    verdict: 'invalid',
    message: null,
    ...problems,
    counts: { error: 0, warning: 0, info: 0 },
    findings: [],
    skipped: [],
    skippedCount: 0,
  };
  if (!isValid) return row;
  const { text, toOriginal } = toCheck(read, given);
  try {
    const { counts, findings, skipped, skippedCount } = await printer.inspect(text, size);
    return {
      ...row,
      verdict: judge({ counts, skippedCount }),
      counts,
      // Those that matter most, because only some are listed
      findings: locate(
        ['error', 'warning', 'info'].flatMap((level) => findings.filter(({ severity }) => severity === level)),
        sent,
        toOriginal
      ),
      skipped: locate(skipped, sent, toOriginal),
      skippedCount,
    };
  } catch (err) {
    if (!(err instanceof ToolError)) throw err;
    return { ...row, verdict: 'failed', message: err.message };
  }
}

function describeRow({ row, id, verdict, message, findings, skipped, ...problems }) {
  const about = [
    message,
    describeProblems(problems),
    ...findings.slice(0, 1).map((finding) => `${finding.id} at ${finding.start}: ${finding.message}`),
    ...(findings.length ? [] : skipped.slice(0, 1).map((part) => `not checked (${part.reason}) at ${part.start}`)),
  ];
  const name = id === null ? '' : ` ${JSON.stringify(shorten(id, MAX_NAME))}`;
  return `Row ${row}${name}, ${verdict}: ${shorten(about.filter(Boolean).join('; '), MAX_MESSAGE)}`;
}

function describe({ rowCount, notChecked, verdicts, rows }) {
  const totals = VERDICTS.filter((verdict) => verdicts[verdict]).map((verdict) => `${verdicts[verdict]} ${verdict}`);
  const noticed = rows.filter(({ verdict, problemCount }) => verdict !== 'clean' || problemCount);
  const left = noticed.length - MAX_LINES;
  return [
    `${rowCount - notChecked} of ${rowCount} rows checked: ${totals.join(', ')}.`,
    ...(notChecked ? [`There was no time for the last ${notChecked}. Send them again.`] : []),
    ...noticed.slice(0, MAX_LINES).map(describeRow),
    ...(left > 0 ? [`${left} more rows are not in this text.`] : []),
  ].join('\n');
}

export const validateTemplateBatch = {
  name: 'validate_template_batch',
  title: 'Check a template with many rows',
  description:
    'Fills in a label template with each row of values and checks it as validate_label does, to find the rows that break the label. Each row starts with a new printer.',
  input: z.strictObject({
    template,
    rows: z
      .array(z.strictObject({ id: z.string().max(100).optional().describe('To find the row again'), values }))
      .min(1)
      .max(MAX_ROWS),
    paper,
  }),
  output: z.strictObject({
    rowCount: z.int(),
    notChecked: z.int().describe('How many of the last rows are missing, because there was no time'),
    verdicts: z.strictObject(Object.fromEntries(VERDICTS.map((verdict) => [verdict, z.int()]))),
    rows: z.array(
      z.strictObject({
        row: z.int().describe('From 1'),
        id: z.string().nullable(),
        verdict: z.enum(VERDICTS).describe('invalid: see problems. failed: see message'),
        message: z.string().nullable(),
        ...problemList,
        counts: COUNTS,
        findings: z
          .array(z.strictObject({ id: z.string(), severity: SEVERITY, ...place }))
          .describe(`At most ${MAX_LISTED}, with their place in the template`),
        skipped: z.array(z.strictObject({ check: z.enum(['layout', 'scan']), reason: z.string(), ...place })),
        skippedCount: z.int(),
      })
    ),
  }),
  async run({ template: sent, rows, paper: size }, { printer }) {
    // The call would be stopped later, without any result
    const end = performance.now() + printer.limits.timeoutMs / 2;
    const read = readTemplate(sent);
    const checked = [];
    for (const row of rows) {
      if (checked.length && performance.now() > end) break;
      checked.push({ row: checked.length + 1, ...(await checkRow(read, sent, row, { paper: size, printer })) });
    }
    const countOf = (verdict) => checked.filter((row) => row.verdict === verdict).length;
    const result = {
      rowCount: rows.length,
      notChecked: rows.length - checked.length,
      verdicts: Object.fromEntries(VERDICTS.map((verdict) => [verdict, countOf(verdict)])),
      rows: checked,
    };
    return { result, text: describe(result) };
  },
};
