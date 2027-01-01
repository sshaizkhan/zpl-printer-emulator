import { z } from 'zod';
import { paper, zpl } from '../arguments.mjs';

const MAX_LINES = 20; // of the text. The structured result has all
export const SEVERITY = z.enum(['error', 'warning', 'info']);
export const COUNTS = z.strictObject({ error: z.int(), warning: z.int(), info: z.int() });
export const place = {
  message: z.string(),
  command: z.string().nullable(),
  line: z.int(),
  column: z.int(),
  start: z.int().describe('Offset in the ZPL, in UTF-16 code units from 0'),
  end: z.int().describe('The offset after the last one'),
};

export function judge({ counts, skippedCount }) {
  if (counts.error) return 'errors';
  if (counts.warning) return 'warnings';
  return skippedCount ? 'incomplete' : 'clean';
}

const plural = (count, name) => `${count} ${name}${count === 1 ? '' : 's'}`;
export const describePlace = ({ command, line, column, start, end, message }) =>
  `line ${line}, column ${column}, offsets ${start}-${end}${command ? `, ${command}` : ''}: ${message}`;

function describe({ verdict, labels, findings, counts, skipped, skippedCount, notAsked }) {
  const total = counts.error + counts.warning + counts.info;
  const lines = [
    ...findings.map((finding) => `${finding.severity} ${finding.id}, ${describePlace(finding)}`),
    ...skipped.map((part) => `not checked (${part.check}, ${part.reason}), ${describePlace(part)}`),
  ];
  const left = total + skippedCount - Math.min(lines.length, MAX_LINES);
  return [
    `Verdict: ${verdict}. ${plural(labels, 'label')}, ${plural(counts.error, 'error')}, ${plural(counts.warning, 'warning')}.`,
    ...(notAsked.length ? ['Not checked: texts over something else. Set overlaps: true for that.'] : []),
    ...lines.slice(0, MAX_LINES),
    ...(left ? [`${left} more are not in this text.`] : []),
  ].join('\n');
}

export const validateLabel = {
  name: 'validate_label',
  title: 'Check a label',
  description:
    'Finds mistakes in ZPL, with the offsets of the part to change: unknown commands, wrong parameters, text or barcodes that are cut off, missing stored formats, and barcodes that cannot be read. Prints nothing. Only the verdict "clean" means that all checks that were asked for ran and found no mistake.',
  input: z.strictObject({
    zpl,
    paper,
    formatsElsewhere: z
      .boolean()
      .default(false)
      .describe('Whether a stored format that the ZPL recalls can be in the printer already'),
    overlaps: z
      .boolean()
      .default(false)
      .describe('Also look for texts that are printed over something else. Slower, and can be meant'),
  }),
  output: z.strictObject({
    verdict: z.enum(['errors', 'warnings', 'incomplete', 'clean']),
    labels: z.int().describe('How many labels the ZPL has'),
    findings: z.array(z.strictObject({ id: z.string(), severity: SEVERITY, ...place })),
    counts: COUNTS,
    omitted: COUNTS.describe('How many findings are not listed'),
    skipped: z.array(z.strictObject({ check: z.enum(['layout', 'scan']), reason: z.string(), ...place })),
    skippedCount: z.int(),
    notAsked: z.array(z.enum(['overlaps'])).describe('Checks that this call has not turned on'),
  }),
  async run({ zpl: sent, paper: size, formatsElsewhere, overlaps }, { printer }) {
    const { labels, findings, counts, omitted, skipped, skippedCount } = await printer.inspect(sent, size, {
      isAlone: formatsElsewhere,
      withOverlaps: overlaps,
    });
    const verdict = judge({ counts, skippedCount });
    const notAsked = overlaps ? [] : ['overlaps'];
    const result = { verdict, labels, findings, counts, omitted, skipped, skippedCount, notAsked };
    return { result, text: describe(result) };
  },
};
