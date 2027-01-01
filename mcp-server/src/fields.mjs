/** Finds the fields of a label: what they have, where they are placed, and where they stand in the ZPL that was sent. */
import { createHash } from 'node:crypto';
import { BARCODES, readFields } from '../../core/fields.js';
import { hasOpenPlaces, parametersOf, parse } from '../../core/designer/parse.mjs';
import { printsNothing } from '../../core/formats.js';
import { MAX_TOP } from '../../core/label-defaults.js';
import { isDoubled } from '../../core/low-density.js';
import { Prefixes } from '../../core/prefixes.js';
import { tokenize } from '../../core/tokens.js';

const DATA = /^(?:F[DV]|SN)$/;
const POSITION = /^F[OT]$/;
const ORIENTATION = /^[NRIB]$/;

const lastOf = (tokens, test) => tokens.findLast(({ code }) => test.test(code ?? ''));
const dataOf = (tokens) => lastOf(tokens, DATA)?.parameters.replace(/[\r\n]/g, '') ?? null;

/** The labels that ZPL prints, as [start, end], in the ZPL with the usual prefixes. */
function findLabels(zpl) {
  const found = [];
  let start = null;
  for (const { name, start: from, end } of tokenize(zpl)) {
    if (name === '^XA') start ??= from;
    if (name !== '^XZ' || start === null) continue;
    const to = from + '^XZ'.length;
    if (!printsNothing(zpl.slice(start, Math.min(to, end)))) found.push([start, to]);
    start = null;
  }
  return found;
}

/**
 * Where the fields of a label stand in the ZPL that was sent: [{ start, end, line, column } or null], and why some are
 * null. printed are its fields when all is filled in, and count is the number of labels that the ZPL prints.
 */
function locate(sent, { number, count, density }, printed) {
  const { zpl, toOriginal } = new Prefixes().normalize(sent);
  const labels = findLabels(zpl);
  const hasCancel = /~J[AR]/i.test(zpl); // it cancels the labels before it, so the last ones are left
  const isKnown = labels.length === count || (hasCancel && labels.length > count);
  const label = isKnown && labels[labels.length - count + number - 1];
  const without = (reason) => ({ sources: printed.map(() => null), reason });
  if (!label) return without('not_matched');

  const [start, end] = label;
  const text = zpl.slice(start, end);
  if (/\^XF/i.test(text)) return without('stored_format');
  const { fields } = parse(text, { density })[0];
  const reason = /\^F[NE]/i.test(text) ? 'numbered_field' : 'not_matched';
  if (fields.length !== printed.length) return without(reason);

  const sources = fields.map((field, i) => {
    if (field.kind !== printed[i].kind || dataOf(field.tokens) !== dataOf(printed[i].tokens)) return null;
    const [from, to] = [field.start, field.end].map((offset) => toOriginal(start + offset));
    const before = sent.slice(0, from);
    return { start: from, end: to, line: before.split('\n').length, column: from - before.lastIndexOf('\n') };
  });
  return { sources, reason: sources.includes(null) ? reason : null };
}

// How a field is turned, or null for one that cannot be
function orientationOf({ kind, tokens, settings }) {
  const own = lastOf(tokens, kind === 'text' ? /^A@?$/ : /^(?:B[^Y]|GS)$/);
  if ((kind !== 'text' && !own) || /^B[DQ]$/.test(own?.code)) return null;
  const [first = ''] = own ? parametersOf([own], own.code) : [];
  const letter = (own?.code === 'A' ? first[1] : first[0])?.toUpperCase();
  return ORIENTATION.test(letter) ? letter : settings.FW[0];
}

const justificationOf = ({ tokens, settings }) =>
  parametersOf(tokens, lastOf(tokens, POSITION)?.code)[2] || settings.FW[1];

/**
 * The position that the ZPL gives to a field. isOpen: whether it is a ^FT without one of its coordinates, and placed is
 * the same field with both, if they are known.
 */
function positionOf(field, placed, read) {
  const command = lastOf(field.tokens, POSITION);
  if (!command) return { x: 0, y: 0, basis: 'default', command: null };
  const { name } = command;
  const isOpen = ({ tokens }) => command.code === 'FT' && [0, 1].some((i) => !parametersOf(tokens, 'FT')[i]);
  if (read?.tokens.some((token) => token.name === '^FM') && (read.x !== field.x || read.y !== field.y)) {
    return { x: read.x, y: read.y, basis: 'given', command: '^FM' };
  }
  if (!isOpen(field)) return { x: field.x, y: field.y, basis: 'given', command: name };
  if (!placed || isOpen(placed)) return { x: null, y: null, basis: 'unknown', command: name };
  return { x: placed.x, y: placed.y, basis: 'computed', command: name };
}

/** What moves or turns the whole label, as { shift, transforms }. */
function readTransforms({ tokens, settings }, zpl) {
  const tops = tokens.filter(({ code, parameters }) => code === 'LT' && /\d/.test(parameters));
  const top = tops
    .map(({ parameters, unit }) => Math.round(parseFloat(parameters) * unit))
    .findLast((dots) => Math.abs(dots) <= MAX_TOP);
  return {
    shift: [-settings.LS[0], top ?? 0],
    transforms: [
      ...(settings.PO[0] === 'I' ? ['label_inverted'] : []),
      ...(settings.PM[0] === 'Y' ? ['label_mirrored'] : []),
      ...(isDoubled(zpl) ? ['label_doubled'] : []),
    ],
  };
}

/** A short name for exactly this ZPL, so that a change of it can be noticed. */
export const revisionOf = (zpl) => createHash('sha256').update(zpl).digest('hex').slice(0, 16);

/** The fields of one label, as { labels, fields, unlocated }: labels is how many there are. fields is null without it. */
export async function readLabelFields(zpl, paper, label, printer) {
  const { labels } = await printer.listLabels(zpl, paper);
  const chosen = labels[label - 1];
  if (!chosen) return { labels: labels.length, fields: null, unlocated: null };
  const complete = await printer.completeLabel(chosen, paper);
  const about = { number: label, count: labels.length, density: paper.density };
  return { labels: labels.length, ...listFields(zpl, complete, about) };
}

/**
 * The fields of one label: { fields, unlocated }. sent is the ZPL of the call, label is { zpl, placed } of completeLabel()
 * in core/offline.js, and number is the one of it among count labels. docs/mcp-contracts.md has the keys of a field.
 */
function listFields(sent, { zpl, placed }, { number, count, density }) {
  const [label] = parse(zpl, { density });
  const isClock = /\^FC/i.test(zpl); // what it prints moves the field after it
  const [complete] = hasOpenPlaces(label) && !isClock ? parse(placed, { density }) : [];
  const read = new Map(readFields(zpl, density).map((field) => [lastOf(field.tokens, DATA).start, field]));
  const { shift, transforms } = readTransforms(label, zpl);
  const { sources, reason } = locate(sent, { number, count, density }, label.fields);

  const fields = label.fields.map((field, i) => {
    const { tokens, kind, settings } = field;
    const barcode = lastOf(tokens, /^B[^Y]$/);
    const isData = kind === 'text' || kind === 'barcode';
    const found = read.get(lastOf(tokens, DATA)?.start);
    const position = positionOf(field, complete?.fields[i], found);
    const home = position.command === '^FM' ? [0, 0] : settings.LH;
    const justified = { 1: ['right_justified'], 2: ['auto_justified'] }[justificationOf(field)] ?? [];
    return {
      ref: `${number}.${i + 1}`,
      type: barcode && kind === 'barcode' ? (BARCODES[barcode.code] ?? 'barcode') : kind,
      data: isData ? (found?.data ?? '') : null,
      position,
      offset: { x: home[0] + shift[0], y: home[1] + shift[1] },
      orientation: orientationOf(field),
      transforms: [...transforms, ...justified],
      source: sources[i],
    };
  });
  return { fields, unlocated: reason };
}
