import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { moveFields, writeContent } from '../../../core/designer/edit.mjs';
import { escapeValue, parse } from '../../../core/designer/parse.mjs';
import { Prefixes } from '../../../core/prefixes.js';
import { paper, zpl } from '../arguments.mjs';
import { drawLabel } from '../draw.mjs';
import { readLabelFields, revisionOf } from '../fields.mjs';
import { barcode, describeBarcode } from '../tools/scan-barcodes.mjs';
import { COUNTS, describePlace, judge, place, SEVERITY } from '../tools/validate-label.mjs';

const MAX_FINDINGS = 10;
const MAX_SHOWN = 300; // characters of a part of the ZPL in the text
const MAX_DOTS = 32000; // of a position, in Zebra's guide
const REASONS = ['stale_revision', 'field_not_found', 'not_located', 'unsupported', 'not_exact', 'changes_others'];
const INSPECT = 'Call inspect_label again';

/** Why a field cannot be changed. It is a result, because the ZPL is not at fault. */
class Refusal extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

/** The token to change, or a refusal if there is not exactly one. */
function onlyToken(field, test, what) {
  const found = field.tokens.filter(({ code }) => test.test(code));
  if (found.length === 1) return found[0];
  throw new Refusal('unsupported', `The field has ${found.length ? 'more than one' : 'no'} ${what}`);
}

// The edit of a function of the designer that only changes this token
function editOf(source, token, changed) {
  const end = token.end + changed.length - source.length;
  return { start: token.start, end: token.end, text: changed.slice(token.start, end) };
}

function move(source, field, { position }, { x = position.x, y = position.y }) {
  const token = onlyToken(field, /^F[OT]$/, '^FO or ^FT');
  if (position.basis !== 'given' || position.command !== token.name) {
    throw new Refusal('unsupported', 'The position does not only come from a ^FO or ^FT with coordinates');
  }
  const by = { field, dx: x - position.x, dy: y - position.y, isTyped: true };
  return editOf(source, token, moveFields(source, [by]));
}

function write(source, field, data) {
  if (field.kind !== 'text' && field.kind !== 'barcode') throw new Refusal('unsupported', 'The field has no data');
  const token = onlyToken(field, /^(?:F[DV]|SN)$/, '^FD');
  const special = field.tokens.find(({ code }) => /^(?:SN|SF|FC)$/.test(code));
  if (special) throw new Refusal('unsupported', `${special.name} changes the data when it is printed`);
  // The codes of ^BX, such as _1 for the FNC1 of GS1, can only be written here
  const isMatrix = field.tokens.findLast(({ code }) => /^B[^Y]$/.test(code))?.code === 'BX';
  return editOf(source, token, writeContent(source, field, isMatrix ? data : escapeValue(field.tokens, data)));
}

const apply = (source, edits) =>
  [...edits]
    .sort((a, b) => b.start - a.start)
    .reduce((text, { start, end, text: part }) => text.slice(0, start) + part + text.slice(end), source);

/** One edit that does the same as some. */
function join(source, edits) {
  const start = Math.min(...edits.map((edit) => edit.start));
  const end = Math.max(...edits.map((edit) => edit.end));
  const shifted = edits.map((edit) => ({ ...edit, start: edit.start - start, end: edit.end - start }));
  return { start, end, oldText: source.slice(start, end), newText: apply(source.slice(start, end), shifted) };
}

const withoutSource = ({ source, ...field }) => field;

/** The edit, as { start, end, oldText, newText }. Throws a Refusal. */
async function findEdit({ zpl: source, paper: size, ref, revision, x, y, data }, printer) {
  if (revision !== revisionOf(source)) {
    throw new Refusal('stale_revision', `The ZPL is not the one that the reference is about. ${INSPECT}`);
  }
  if (new Prefixes().normalize(source).zpl !== source) {
    throw new Refusal('unsupported', 'The ZPL changes its prefixes, or has control characters or binary data');
  }
  const [label, number] = ref.split('.').map(Number);
  const before = await readLabelFields(source, size, label, printer);
  const target = before.fields?.[number - 1];
  if (!target) throw new Refusal('field_not_found', `There is no field ${ref}. ${INSPECT}`);
  if (!target.source) {
    const reason = before.unlocated ?? 'not_matched';
    throw new Refusal('not_located', `The place of the field in the ZPL is not certain (${reason})`);
  }
  const field = parse(source, { density: size.density })
    .flatMap(({ fields }) => fields)
    .find(({ start }) => start === target.source.start);
  if (!field || field.slot || field.tokens.some(({ code }) => code === 'FE')) {
    throw new Refusal('unsupported', 'Its data belongs to a numbered field (^FN)');
  }

  const edits = [
    ...(x === undefined && y === undefined ? [] : [move(source, field, target, { x, y })]),
    ...(data === undefined ? [] : [write(source, field, data)]),
  ];
  const edit = join(source, edits);
  const after = await readLabelFields(apply(source, edits), size, label, printer);
  const wanted = { ...withoutSource(target), position: { ...target.position, x: x ?? target.position.x } };
  wanted.position.y = y ?? target.position.y;
  wanted.data = data ?? target.data;
  const fields = after.fields?.map(withoutSource) ?? [];
  if (!isDeepStrictEqual(fields[number - 1], wanted)) {
    throw new Refusal(
      'not_exact',
      'The field cannot have exactly this position or data, for example because of its unit, its character set or the kind of field'
    );
  }
  fields[number - 1] = withoutSource(target);
  if (after.labels !== before.labels || !isDeepStrictEqual(fields, before.fields.map(withoutSource))) {
    throw new Refusal('changes_others', 'Another field depends on this one, such as a ^FT without coordinates');
  }
  return { label, edit };
}

async function readBarcodes(args, printer) {
  const { png, fields } = await drawLabel({ ...args, copy: 1 }, printer);
  return png && (await printer.readLabel(png, fields)).barcodes.map(({ type, data }) => ({ type, data }));
}

// Those that are not in others. Each counts once
function without(list, others) {
  const left = [...others];
  return list.filter((each) => {
    const index = left.findIndex((other) => isDeepStrictEqual(other, each));
    if (index >= 0) left.splice(index, 1);
    return index < 0;
  });
}

/** What the check finds in the new ZPL, and which barcodes can be read before and after. */
async function checkPatched({ zpl: source, paper: size }, label, patched, printer) {
  const { counts, findings, skippedCount } = await printer.inspect(patched, size);
  const [before, after] = [
    await readBarcodes({ zpl: source, paper: size, label }, printer),
    await readBarcodes({ zpl: patched, paper: size, label }, printer),
  ];
  return {
    verdict: judge({ counts, skippedCount }),
    counts,
    findings: findings.slice(0, MAX_FINDINGS),
    barcodes: before && after && { lost: without(before, after), added: without(after, before), read: after.length },
  };
}

const shorten = (text) => (text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}...` : text);

function describe({ status, reason, message, ref, edit, check, revision }) {
  if (status === 'refused') return `Not changed (${reason}): ${message}.`;
  const { verdict, counts, findings, barcodes } = check;
  const { lost = [], added = [], read = 0 } = barcodes ?? {};
  return [
    `Proposed for field ${ref}: replace offsets ${edit.start}-${edit.end}. Nothing was saved.`,
    `Old: ${JSON.stringify(shorten(edit.oldText))}`,
    `New: ${JSON.stringify(shorten(edit.newText))}`,
    `Then: ${verdict}, ${counts.error} errors, ${counts.warning} warnings. Revision ${revision}.`,
    ...findings.slice(0, 3).map((finding) => shorten(`${finding.severity} ${finding.id}, ${describePlace(finding)}`)),
    barcodes ? `${read} barcodes can be read.` : 'The barcodes could not be compared.',
    ...lost.slice(0, 3).map((each) => `Not read any more: ${shorten(describeBarcode(each))}`),
    ...added.slice(0, 3).map((each) => `Newly read: ${shorten(describeBarcode(each))}`),
  ].join('\n');
}

export const patchLabelField = {
  name: 'patch_label_field',
  title: 'Change one field of a label',
  description:
    'Moves one field of inspect_label or replaces its data, and leaves all other ZPL as it is. Returns the edit and the new ZPL with its findings. Saves nothing.',
  input: z
    .strictObject({
      zpl,
      paper,
      ref: z
        .string()
        .regex(/^[1-9]\d{0,5}\.[1-9]\d{0,5}$/, 'must be a reference such as 1.2')
        .describe('Of inspect_label'),
      revision: z.string().describe('Of the same answer'),
      x: z.int().min(0).max(MAX_DOTS).optional().describe('Dots, as position of inspect_label'),
      y: z.int().min(0).max(MAX_DOTS).optional(),
      data: z.string().optional().describe('Printed as it is'),
    })
    .refine(({ x, y, data }) => [x, y, data].some((each) => each !== undefined), 'Give x, y or data'),
  output: z.strictObject({
    status: z.enum(['patched', 'refused']),
    reason: z.enum(REASONS).nullable(),
    message: z.string().nullable(),
    ref: z.string(),
    revision: z.string().describe('Of the new ZPL, or of the one that was sent if it is refused'),
    edit: z
      .strictObject({ start: z.int(), end: z.int(), oldText: z.string(), newText: z.string() })
      .nullable()
      .describe('The only part that changes, in the ZPL that was sent'),
    zpl: z.string().nullable(),
    check: z
      .strictObject({
        verdict: z.enum(['errors', 'warnings', 'incomplete', 'clean']),
        counts: COUNTS,
        findings: z.array(z.strictObject({ id: z.string(), severity: SEVERITY, ...place })),
        barcodes: z
          .strictObject({ lost: z.array(barcode), added: z.array(barcode), read: z.int() })
          .nullable()
          .describe('What can be read from the image of this label, compared with before'),
      })
      .nullable()
      .describe('Of the new ZPL'),
  }),
  async run(args, { printer }) {
    const { zpl: source, ref } = args;
    let result;
    try {
      const { label, edit } = await findEdit(args, printer);
      const patched = source.slice(0, edit.start) + edit.newText + source.slice(edit.end);
      const check = await checkPatched(args, label, patched, printer);
      const facts = { reason: null, message: null, ref, revision: revisionOf(patched) };
      result = { status: 'patched', ...facts, edit, zpl: patched, check };
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      const { reason, message } = err;
      const facts = { reason, message, ref, revision: revisionOf(source) };
      result = { status: 'refused', ...facts, edit: null, zpl: null, check: null };
    }
    return { result, text: describe(result) };
  },
};
