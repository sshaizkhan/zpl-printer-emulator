/**
 * Checks a label and corrects it in one call. An agent that does this with the other tools has to write the whole ZPL
 * again for each of them, and waits for the model after each. benchmark/README.md has numbers.
 */
import { z } from 'zod';
import { PAPER_TEXT, readPaper } from '../arguments.mjs';
import { drawLabel } from '../draw.mjs';
import { ToolError } from '../errors.mjs';
import { createLabel, openLabel } from '../files.mjs';
import { shrink } from '../../../core/preview.js';
import { MAX_INCHES, dotsToInches } from '../../../core/units.js';
import { judge } from './validate-label.mjs';

const MAX_LEFT = 10; // findings in the answer. The counts have all
const NOTHING = { id: 'no_label', message: 'It is empty, so nothing is printed', line: 1, command: null };
const MAX_SHOWN = 8000; // characters of a file that the answer has. An image can have many more

/**
 * The paper, if the agent does not tell it: what the ^PW and ^LL say, because both are in dots. A file that has only one
 * of them, or smaller ones, can also be for the standard paper. Then the larger one of both counts.
 */
function guessPaper(zpl, isFile) {
  const [width, height] = ['PW', 'LL'].map((code) =>
    Math.max(...Array.from(zpl.matchAll(new RegExp(`\\^${code}\\s*(\\d+)`, 'gi')), ([, dots]) => Number(dots)))
  );
  const standard = readPaper('4x6in 203dpi');
  const isPlausible = (dots) => dots >= 100 && dots <= 8000;
  if (/\^MU\s*[IM]/i.test(zpl)) return standard; // they are not in dots
  // A label that is too large for a printer with 203 dpi is for another one
  for (const dpi of [203, 300, 600]) {
    const { density } = readPaper(`4x6in ${dpi}dpi`);
    const [inches, length] = [width, height].map((dots) => (isPlausible(dots) ? dotsToInches(dots, density) : 0));
    if (inches > MAX_INCHES.width || length > MAX_INCHES.height) continue;
    if (!isFile && inches && length) return { ...standard, density, width: inches, height: length };
    return {
      ...standard,
      density,
      width: Math.max(inches, standard.width),
      height: Math.max(length, standard.height),
    };
  }
  return standard;
}

const round = (size) => Number(size.toFixed(2));
const DPI = { 8: 203, 12: 300, 24: 600 };
const describePaper = ({ width, height, density }) => `${round(width)}x${round(height)}in ${DPI[density]}dpi`;

/** Changes what the agent asks for. Each text must fit at one place only, so that it is clear which one is meant. */
function applyEdits(zpl, edits) {
  const ends = (text) => (zpl.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text);
  return edits.reduce((text, edit, i) => {
    const old = ends(edit.old);
    const at = text.indexOf(old);
    const isTwice = at >= 0 && text.includes(old, at + 1); // the places can overlap, as those of AA in AAA
    if (at < 0 || isTwice) {
      const found = isTwice ? 'there more than once' : 'not there';
      const message = `edits.${i}.old: it must be in the label once, and is ${found}. Nothing has changed`;
      throw new ToolError('invalid_arguments', message);
    }
    return text.slice(0, at) + ends(edit.new) + text.slice(at + old.length);
  }, zpl);
}

const describePart = ({ line, message, command }) => `Line ${line}${command ? `, ${command}` : ''}: ${message}`;

function describe({ verdict, changes, left, leftCount, paper, zpl }, { name, isSaved }) {
  const lines = [];
  const state = verdict === 'clean' ? 'has no mistake that the check knows' : 'still has problems';
  if (!changes.length) {
    const saved = isSaved ? `${name} is saved. ` : '';
    lines.push(`${saved}${verdict === 'clean' ? `${name} ${state}. ` : ''}Nothing was corrected.`);
  } else lines.push(`${name} is corrected${isSaved ? ' and saved' : ''}. It now ${state}.`);
  for (const { line, before, after, message } of changes)
    lines.push(`Line ${line}: ${before} is now ${after}. ${message}`);
  if (paper) lines.push(`It was checked for ${paper}. Set paper if that is wrong.`);
  if (left.length) lines.push(`Not corrected, ${leftCount} in all:`, ...left.map(describePart));
  if (zpl !== undefined) lines.push('', zpl);
  return lines.join('\n');
}

// Most of it is in docs/mcp-contracts.md, because the agent pays for each word in every request
const inputWith = (more) =>
  z
    .strictObject({
      file: z.string().optional(),
      zpl: z.string().optional().describe('With file, it is saved there'),
      edits: z
        .array(z.strictObject({ old: z.string().min(1), new: z.string() }))
        .optional()
        .describe('Done first'),
      paper: PAPER_TEXT.optional(),
      save: z.boolean().default(true),
      ...more,
    })
    .refine(({ file, zpl }) => file !== undefined || zpl !== undefined, 'Give file, zpl or both');

export const fixLabel = {
  name: 'fix_label',
  title: 'Check and correct a label',
  description:
    'Use this instead of Read and Write for existing ZPL. With file, it returns the label. It corrects wrong commands, unreadable barcodes, and what is cut off or covered, so do not calculate sizes. It does not know what was meant, so look for other mistakes. Correct those and what is left with edits.',
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  input: inputWith({}),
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
    paper: z.string().optional().describe('What was guessed'),
    zpl: z.string().optional(),
  }),
  async run({ file, zpl: sent, edits = [], paper: text, save, image }, { printer }) {
    const isWritten = file !== undefined && sent !== undefined;
    const label = isWritten
      ? createLabel(file, sent)
      : file === undefined
        ? { zpl: sent }
        : openLabel(file, printer.limits);
    const edited = applyEdits(label.zpl, edits);
    const paper = text === undefined ? guessPaper(edited, sent === undefined) : readPaper(text);
    const { zpl, changes, report } = await printer.fix(edited, paper);
    const isSaved = !!label.save && save && (isWritten || zpl !== label.zpl);

    // The agent does not know it yet, or has to save it
    const isNew = file !== undefined && !isWritten && !edits.length && zpl.length <= MAX_SHOWN;
    const hasToSee = isNew || (!isSaved && zpl !== label.zpl);

    const { findings, counts, skipped, skippedCount } = report;
    const isEmpty = !zpl.trim();
    if (isEmpty) counts.warning++;
    const all = [
      ...(isEmpty ? [NOTHING] : []),
      ...findings.filter(({ severity }) => severity !== 'info'),
      ...skipped.map(({ check, reason, ...part }) => ({ id: `not_checked_${check}_${reason}`, ...part })),
    ];
    const result = {
      verdict: judge({ counts, skippedCount }),
      saved: isSaved,
      changes,
      left: all.slice(0, MAX_LEFT).map(({ id, message, line, command }) => ({ id, message, line, command })),
      leftCount: counts.error + counts.warning + skippedCount,
      ...(text === undefined ? { paper: describePaper(paper) } : {}),
      ...(hasToSee ? { zpl } : {}),
    };
    const drawn = image && report.labels ? await drawLabel({ zpl, paper, label: 1, copy: 1 }, printer) : {};
    return {
      result,
      text: describe(result, { name: file ?? 'The label', isSaved }),
      png: drawn.png && shrink(drawn.png),
      save: isSaved ? () => label.save(zpl) : undefined,
    };
  },
};

/**
 * The same with a parameter for the image, for a server with all tools. Otherwise agents look at each label, and every
 * look is a request with everything before it again, see the eighth trial in benchmark/README.md.
 */
export const fixLabelWithImage = {
  ...fixLabel,
  input: inputWith({ image: z.boolean().default(false).describe('For the user') }),
};
