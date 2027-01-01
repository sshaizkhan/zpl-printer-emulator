/**
 * Checks a label and corrects it in one call. An agent that does this with the other tools has to write the whole ZPL
 * again for each of them, and waits for the model after each. benchmark/README.md has numbers.
 */
import { z } from 'zod';
import { drawLabel } from '../draw.mjs';
import { openLabel } from '../files.mjs';
import { judge } from './validate-label.mjs';

const PAPER = /^(\d+(?:\.\d+)?) ?x ?(\d+(?:\.\d+)?) ?(in|cm|mm)?(?:[ ,@]+(152|203|300|600) ?dpi)?$/i;
const DENSITIES = { 152: 6, 203: 8, 300: 12, 600: 24 };
const MAX_LEFT = 10; // findings in the answer. The counts have all

function readPaper(text) {
  const [, width, height, unit = 'in', dpi = 203] = PAPER.exec(text.trim());
  return { width: Number(width), height: Number(height), unit: unit.toLowerCase(), density: DENSITIES[dpi] };
}

const describePart = ({ line, message, command }) => `Line ${line}${command ? `, ${command}` : ''}: ${message}`;

function describe({ verdict, changes, left, leftCount }, { name, isSaved, zpl }) {
  const lines = [];
  const state = verdict === 'clean' ? 'passes all checks, and every barcode can be read' : 'still has problems';
  if (!changes.length) {
    lines.push(verdict === 'clean' ? `${name} ${state}. Nothing was changed.` : `Nothing was changed.`);
  } else lines.push(`${name} is corrected${isSaved ? ' and saved' : ''}. It now ${state}.`);
  for (const { line, before, after, message } of changes)
    lines.push(`Line ${line}: ${before} is now ${after}. ${message}`);
  if (left.length) lines.push(`Not corrected, ${leftCount} in all:`, ...left.map(describePart));
  if (changes.length && !isSaved) lines.push('', zpl);
  return lines.join('\n');
}

export const fixLabel = {
  name: 'fix_label',
  title: 'Check and correct a label',
  description:
    'Checks a ZPL label and corrects its file: wrong commands, anything cut off or printed over, unreadable barcodes, missing formats. Texts and data stay. It checks the result too, so you need not read the file or check again unless it says that something is left.',
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  // Most of it is in docs/mcp-contracts.md, because the agent pays for each word in every request
  input: z
    .strictObject({
      file: z.string().optional(),
      zpl: z.string().optional().describe('Without a file'),
      paper: z
        .string()
        .refine((text) => PAPER.test(text.trim()), 'must be like 4x6in 203dpi')
        .default('4x6in 203dpi'),
      save: z.boolean().default(true),
      image: z.boolean().default(false),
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
  async run({ file, zpl: sent, paper: text, save, image }, { printer }) {
    const paper = readPaper(text);
    const label = file === undefined ? { zpl: sent } : openLabel(file, printer.limits);
    const { zpl, changes, report } = await printer.fix(label.zpl, paper);
    const isSaved = !!label.save && save && zpl !== label.zpl;
    if (isSaved) label.save(zpl);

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
      ...(changes.length && !isSaved ? { zpl } : {}),
    };
    const drawn = image && report.labels ? await drawLabel({ zpl, paper, label: 1, copy: 1 }, printer) : {};
    return { result, text: describe(result, { name: file ?? 'The label', isSaved, zpl }), png: drawn.png };
  },
};
