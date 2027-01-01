import { z } from 'zod';
import { BARCODES } from '../../../core/fields.js';
import { paper, selection, zpl } from '../arguments.mjs';
import { describeDrawn, drawLabel, drawn } from '../draw.mjs';

const TYPES = [...new Set(Object.values(BARCODES))].sort();
export const RESULTS = ['matched', 'mismatched', 'unreadable', 'unsupported', 'skipped', 'missing'];
const HAS_CHECK_DIGIT = /^(?:ean8|ean13|upca)$/; // which the ZPL can leave out

/** What a barcode of the ZPL that was not read should be, compared with an expected one. */
function isMeant(unread, { type, data }) {
  if (type && type !== unread.type) return false;
  const [sent, wanted] = [unread.data, data].map((text) => text.replace(/[()\x1d]/g, ''));
  return sent === wanted || (HAS_CHECK_DIGIT.test(unread.type) && sent === wanted.slice(0, -1));
}

/**
 * Compares what is expected with what was read. Each barcode counts once. The ZPL only tells why one was not read.
 * Returns the expected ones with their result.
 */
export function compare(expected, { barcodes, unread }) {
  const results = new Map();
  const assign = (candidates, fits, resultOf) => {
    const free = new Set(candidates);
    // Those with a type first, because the others can take what is left
    for (const wanted of [...expected].sort((a, b) => Number(!a.type) - Number(!b.type))) {
      if (results.has(wanted)) continue;
      const found = [...free].find((candidate) => fits(candidate, wanted));
      if (!found) continue;
      free.delete(found);
      results.set(wanted, resultOf(found));
    }
    return [...free];
  };
  const isSame = (read, { type, data }) => read.data === data && (!type || read.type === type);
  const isOther = (read, { type, data }) => !type || read.type === type || read.data === data;
  const others = assign(barcodes, isSame, () => 'matched');
  assign(unread, isMeant, ({ reason }) => reason);
  assign(others, isOther, () => 'mismatched');
  return expected.map((wanted) => ({ ...wanted, result: results.get(wanted) ?? 'missing' }));
}

export function judge(expected) {
  if (!expected.length) return 'not_checked';
  const others = expected.filter(({ result }) => result !== 'matched');
  if (!others.length) return 'matched';
  return others.every(({ result }) => result === 'unsupported' || result === 'skipped') ? 'incomplete' : 'failed';
}

export const describeBarcode = ({ type, data }) => `${type ?? 'barcode'} ${JSON.stringify(data)}`;

const describe = ({ verdict, barcodes, unread, expected, ...facts }) =>
  [
    `Verdict: ${verdict}. ${describeDrawn(facts)}`,
    ...barcodes.map((barcode) => `Read at ${barcode.x},${barcode.y}: ${describeBarcode(barcode)}`),
    ...unread.map((barcode) => `Not read (${barcode.reason}): ${describeBarcode(barcode)}`),
    ...expected.map((barcode) => `Expected, ${barcode.result}: ${describeBarcode(barcode)}`),
  ].join('\n');

export const barcode = z.strictObject({ type: z.string(), data: z.string() });

export const expected = z
  .array(
    z.strictObject({
      type: z
        .string()
        .refine((type) => TYPES.includes(type), `must be one of ${TYPES.join(', ')}`)
        .optional()
        .describe('Such as code128, qrcode, ean13 or datamatrix'),
      data: z.string().min(1).describe('What a scanner returns, with check digits. GS1 data is like (00)123'),
    })
  )
  .max(100)
  .optional();

export const scanBarcodes = {
  name: 'scan_barcodes',
  title: 'Read the barcodes of a label',
  description:
    'Draws one label of ZPL and reads the barcodes from its pixels, as a scanner would. With expected, it compares them: only the verdict "matched" means that each one was read with this data. That the ZPL contains the data does not count. This is about the drawn image, not about a print.',
  input: z.strictObject({
    zpl,
    paper,
    ...selection,
    expected: expected.describe('The barcodes that must be on the label. List one twice if it must be there twice'),
  }),
  output: z.strictObject({
    verdict: z.enum(['matched', 'failed', 'incomplete', 'not_checked']),
    ...drawn,
    barcodes: z.array(barcode.extend({ x: z.int(), y: z.int() })).describe('What was read, with its place in dots'),
    unread: z
      .array(barcode.extend({ reason: z.enum(['unreadable', 'unsupported']) }))
      .describe('What the ZPL has, but nobody could read'),
    expected: z.array(barcode.partial({ type: true }).extend({ result: z.enum(RESULTS) })),
  }),
  async run({ expected = [], ...args }, { printer }) {
    const { facts, png, fields } = await drawLabel(args, printer);
    const read = png ? await printer.readLabel(png, fields) : { barcodes: [], unread: [] };
    const compared = png ? compare(expected, read) : expected.map((wanted) => ({ ...wanted, result: 'skipped' }));
    const result = { verdict: judge(compared), ...facts, ...read, expected: compared };
    return { result, text: describe(result) };
  },
};
