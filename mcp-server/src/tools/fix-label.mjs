/**
 * Checks a label and corrects it in one call. An agent that does this with the other tools has to write the whole ZPL
 * again for each of them, and waits for the model after each. benchmark/README.md has numbers.
 */
import { z } from 'zod';
import { drawLabel } from '../draw.mjs';
import { ToolError } from '../errors.mjs';
import { openLabel } from '../files.mjs';
import { judge } from './validate-label.mjs';

const PAPER = /^(\d+(?:\.\d+)?) ?x ?(\d+(?:\.\d+)?) ?(in|cm|mm)?(?:[ ,@]+(152|203|300|600) ?dpi)?$/i;
const DENSITIES = { 152: 6, 203: 8, 300: 12, 600: 24 };
const MAX_LEFT = 10; // findings in the answer. The counts have all
const MAX_SHOWN = 8000; // characters of a file that the answer has. An image can have many more

function readPaper(text) {
  const [, width, height, unit = 'in', dpi = 203] = PAPER.exec(text.trim());
  return { width: Number(width), height: Number(height), unit: unit.toLowerCase(), density: DENSITIES[dpi] };
}

/** Changes what the agent asks for. Each text must be in the label once, so that it is clear which one is meant. */
function applyEdits(zpl, edits) {
  const ends = (text) => (zpl.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text);
  return edits.reduce((text, edit, i) => {
    const count = text.split(ends(edit.old)).length - 1;
    if (count !== 1) {
      const message = `edits.${i}.old: it must be in the label once, and is there ${count} times. Nothing has changed`;
      throw new ToolError('invalid_arguments', message);
    }
    return text.replace(ends(edit.old), () => ends(edit.new));
  }, zpl);
}

const describePart = ({ line, message, command }) => `Line ${line}${command ? `, ${command}` : ''}: ${message}`;

function describe({ verdict, changes, left, leftCount, zpl }, { name, isSaved }) {
  const lines = [];
  const state = verdict === 'clean' ? 'has no mistake that the check knows' : 'still has problems';
  if (!changes.length) {
    lines.push(verdict === 'clean' ? `${name} ${state}. Nothing was corrected.` : `Nothing was corrected.`);
  } else lines.push(`${name} is corrected${isSaved ? ' and saved' : ''}. It now ${state}.`);
  for (const { line, before, after, message } of changes)
    lines.push(`Line ${line}: ${before} is now ${after}. ${message}`);
  if (left.length) lines.push(`Not corrected, ${leftCount} in all:`, ...left.map(describePart));
  if (zpl !== undefined) lines.push('', zpl);
  return lines.join('\n');
}

export const fixLabel = {
  name: 'fix_label',
  title: 'Check and correct a label',
  description:
    'Use this instead of Read for a ZPL label: it returns the whole file as zpl, after checking it and correcting wrong commands, unreadable barcodes, and anything cut off, hidden or printed over. It does not know what was meant, so look for other mistakes too. Correct them, and what is left, with edits, which are checked and saved.',
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  // Most of it is in docs/mcp-contracts.md, because the agent pays for each word in every request
  input: z
    .strictObject({
      file: z.string().optional(),
      zpl: z.string().optional().describe('Without a file'),
      edits: z
        .array(z.strictObject({ old: z.string().min(1), new: z.string() }))
        .optional()
        .describe('Done first'),
      paper: z
        .string()
        .refine((text) => PAPER.test(text.trim()), 'must be like 4x6in 203dpi')
        .default('4x6in 203dpi'),
      save: z.boolean().default(true),
      image: z.boolean().default(false).describe('Many tokens'),
    })
    .refine(({ file, zpl }) => (file === undefined) !== (zpl === undefined), 'Give either file or zpl'),
  output: z.strictObject({
    verdict: z.enum(['errors', 'warnings', 'incomplete', 'clean']),
    saved: z.boolean(),
    changes: z.array(
      z.strictObject({ id: z.string(), message: z.string(), line: z.int(), before: z.string(), after: z.string() })
    ),
    left: z.array(
      z.strictObject({ id: z.string(), message: z.string(), line: z.int(), command: z.string().nullable() })
    ),
    leftCount: z.int(),
    zpl: z.string().optional(),
  }),
  async run({ file, zpl: sent, edits = [], paper: text, save, image }, { printer }) {
    const paper = readPaper(text);
    const label = file === undefined ? { zpl: sent } : openLabel(file, printer.limits);
    const { zpl, changes, report } = await printer.fix(applyEdits(label.zpl, edits), paper);
    const isSaved = !!label.save && save && zpl !== label.zpl;
    if (isSaved) label.save(zpl);

    // The agent does not know it yet, or has to save it
    const isNew = file !== undefined && !edits.length && zpl.length <= MAX_SHOWN;
    const hasToSee = isNew || (!isSaved && zpl !== label.zpl);

    const { findings, counts, skipped, skippedCount } = report;
    const all = [
      ...findings.filter(({ severity }) => severity !== 'info'),
      ...skipped.map(({ check, reason, ...part }) => ({ id: `not_checked_${check}_${reason}`, ...part })),
    ];
    const result = {
      verdict: judge({ counts, skippedCount }),
      saved: isSaved,
      changes,
      left: all.slice(0, MAX_LEFT).map(({ id, message, line, command }) => ({ id, message, line, command })),
      leftCount: counts.error + counts.warning + skippedCount,
      ...(hasToSee ? { zpl } : {}),
    };
    const drawn = image && report.labels ? await drawLabel({ zpl, paper, label: 1, copy: 1 }, printer) : {};
    return { result, text: describe(result, { name: file ?? 'The label', isSaved }), png: drawn.png };
  },
};
