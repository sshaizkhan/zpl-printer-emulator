import { z } from 'zod';
import { paper, selection, zpl } from '../arguments.mjs';
import { listFields } from '../fields.mjs';

const MAX_FIELDS = 100;
const MAX_LINES = 20; // of the text. The structured result has all
const MAX_DATA = 40; // characters in the text

const point = z.strictObject({ x: z.int(), y: z.int() });

const shorten = (text) => JSON.stringify(text.length > MAX_DATA ? `${text.slice(0, MAX_DATA)}...` : text);

function describeField({ ref, type, data, position, source }) {
  const { x, y, command, basis } = position;
  const place = x === null ? 'position unknown' : `at ${x},${y}`;
  const from = command ? ` (${command}${basis === 'computed' ? ', computed' : ''})` : ' (no position)';
  const where = source ? `offsets ${source.start}-${source.end}` : 'no place in the ZPL';
  return `${ref} ${type}${data === null ? '' : ` ${shorten(data)}`} ${place}${from}, ${where}`;
}

function describe({ status, labels, label, fields, fieldCount }, first) {
  if (status === 'nothing_to_print') return 'The ZPL has no label to print.';
  if (status === 'label_not_found') return `There is no label ${label}. The ZPL has ${labels}.`;
  const lines = fields.slice(0, MAX_LINES).map(describeField);
  const left = fieldCount - (first - 1) - lines.length;
  return [
    `Label ${label} of ${labels}: ${fieldCount} field${fieldCount === 1 ? '' : 's'}.`,
    ...lines,
    ...(left > 0 ? [`${left} more are not in this text.`] : []),
  ].join('\n');
}

export const inspectLabel = {
  name: 'inspect_label',
  title: 'List the fields of a label',
  description:
    'Lists the texts, barcodes and graphics of one label in order, with their data, position, and offsets in the ZPL. Use it to find the field to change.',
  input: z.strictObject({
    zpl,
    paper,
    label: selection.label,
    first: z.int().min(1).default(1).describe(`The field to start with. At most ${MAX_FIELDS} are listed`),
  }),
  output: z.strictObject({
    status: z.enum(['listed', 'nothing_to_print', 'label_not_found']),
    labels: z.int().describe('How many labels the ZPL has'),
    label: z.int(),
    density: z.int().describe('Dots per mm'),
    fields: z.array(
      z.strictObject({
        ref: z.string().describe('Label and field, counted from 1. Only for this ZPL'),
        type: z.string().describe('text, a kind of barcode such as code128, box, image...'),
        data: z.string().nullable().describe('What the ZPL prints, null for graphics'),
        position: z.strictObject({
          x: z.int().nullable().describe('Dots, as in the command. Not the edge of what is drawn'),
          y: z.int().nullable(),
          basis: z.enum(['given', 'computed', 'default', 'unknown']),
          command: z.string().nullable(),
        }),
        offset: point.describe('What ^LH, ^LS and ^LT add to the position'),
        orientation: z.enum(['N', 'R', 'I', 'B']).nullable(),
        transforms: z.array(
          z.enum(['label_inverted', 'label_mirrored', 'label_doubled', 'right_justified', 'auto_justified'])
        ),
        source: z
          .strictObject({ start: z.int(), end: z.int(), line: z.int(), column: z.int() })
          .nullable()
          .describe('Its place in the ZPL, null if it is not certain'),
      })
    ),
    fieldCount: z.int().describe('How many the label has'),
    unlocated: z
      .enum(['stored_format', 'numbered_field', 'not_matched'])
      .nullable()
      .describe('Why a field of the label has no source'),
  }),
  async run({ zpl: sent, paper: size, label, first }, { printer }) {
    const { labels } = await printer.listLabels(sent, size);
    const facts = { labels: labels.length, label, density: size.density };
    const chosen = labels[label - 1];
    if (!chosen) {
      const status = labels.length ? 'label_not_found' : 'nothing_to_print';
      const result = { status, ...facts, fields: [], fieldCount: 0, unlocated: null };
      return { result, text: describe(result, first) };
    }
    const complete = await printer.completeLabel(chosen, size);
    const all = listFields(sent, complete, { number: label, count: labels.length, density: size.density });
    const fields = all.fields.slice(first - 1, first - 1 + MAX_FIELDS);
    const result = {
      status: 'listed',
      ...facts,
      fields,
      fieldCount: all.fields.length,
      unlocated: all.unlocated,
    };
    return { result, text: describe(result, first) };
  },
};
