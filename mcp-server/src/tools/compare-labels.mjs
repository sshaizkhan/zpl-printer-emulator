import { z } from 'zod';
import { localTime } from '../../../core/clock.js';
import { comparePixels, readPixels } from '../../../core/compare.js';
import { paper, selection, zpl } from '../arguments.mjs';
import { describeDrawn, drawLabel, drawn } from '../draw.mjs';
import { readReference, withReference } from '../reference-png.mjs';

const { status, width, height, problems } = drawn;

function describe({ verdict, tolerance, differentPixels, differentPercent, reference, ...facts }) {
  const size = `${reference.width} x ${reference.height} dots`;
  const difference = `${differentPixels} pixels differ (${Number(differentPercent?.toPrecision(3))}%), and ${tolerance}% may`;
  return [
    {
      match: `Verdict: match. ${difference}.`,
      different: `Verdict: different. ${difference}.`,
      size_mismatch: `Verdict: size_mismatch. The reference has ${size}.`,
      not_compared: 'Verdict: not_compared. An image is missing.',
    }[verdict],
    describeDrawn(facts),
    ...(reference.status === 'rendered' ? [] : [`The reference has no image: ${reference.status}.`]),
    ...reference.problems.map((problem) => `Problem of the reference: ${problem}`),
  ].join('\n');
}

export const compareLabels = {
  name: 'compare_labels',
  title: 'Compare a label with a reference',
  description:
    'Draws one label of ZPL and compares its pixels with a reference: other ZPL, such as that before a change, or a PNG. Use it to prove that nothing else has changed.',
  input: z
    .strictObject({
      zpl,
      referenceZpl: z.string().optional().describe('Drawn with the same paper, label, copy and time'),
      referencePng: z.string().optional().describe('As Base64. Of the same size, and not interlaced'),
      tolerance: z.number().min(0).max(100).default(0).describe('The percentage of pixels that may differ'),
      includeDiff: z.boolean().default(false).describe('Also return an image with the differences in red'),
      paper,
      ...selection,
    })
    .refine(
      ({ referenceZpl, referencePng }) => (referenceZpl === undefined) !== (referencePng === undefined),
      'Give either referenceZpl or referencePng'
    ),
  output: z.strictObject({
    verdict: z.enum(['match', 'different', 'size_mismatch', 'not_compared']),
    tolerance: z.number(),
    differentPixels: z.int().nullable(),
    differentPercent: z.number().nullable(),
    ...drawn,
    reference: z.strictObject({ source: z.enum(['zpl', 'png']), status, width, height, problems }),
  }),
  async run({ referenceZpl, referencePng, tolerance, includeDiff, ...args }, { printer }) {
    // Both are drawn at the same time, or a clock would differ
    const at = { ...args, time: args.time ?? new Date(localTime()).toISOString().slice(0, 19) };
    const fromPng = referencePng !== undefined && readReference(referencePng, printer.checkPixels);
    const other = fromPng
      ? { png: fromPng.png, facts: { status: 'rendered', ...fromPng, problems: [] } }
      : await drawLabel({ ...at, zpl: referenceZpl }, printer);
    const { facts, png, pixels } = await drawLabel(at, printer);

    let verdict = 'not_compared';
    let compared = { differentPixels: null, differentPercent: null, diff: null };
    if (png && other.png) {
      if (facts.width !== other.facts.width || facts.height !== other.facts.height) verdict = 'size_mismatch';
      else {
        const expected = fromPng ? withReference(() => readPixels(other.png)) : other.pixels;
        compared = comparePixels(pixels, expected, tolerance, { withDiff: includeDiff });
        verdict = compared.match ? 'match' : 'different';
      }
    }
    const { differentPixels, differentPercent, diff } = compared;
    const reference = {
      source: fromPng ? 'png' : 'zpl',
      status: other.facts.status,
      width: other.facts.width,
      height: other.facts.height,
      problems: other.facts.problems,
    };
    const result = { verdict, tolerance, differentPixels, differentPercent, ...facts, reference };
    return { result, text: describe(result), png: diff };
  },
};
