/** Draws the label that render_label and scan_barcodes are about, so that both have the same image. */
import { z } from 'zod';
import { readPixels } from '../../core/compare.js';

const MAX_PROBLEMS = 20;
const MAX_LENGTH = 300; // characters of one problem

/** What both tools tell about it. Without an image, what is not known is null. */
export const drawn = {
  status: z.enum(['rendered', 'nothing_to_print', 'label_not_found', 'not_rendered']),
  labels: z.int().describe('How many labels the ZPL has'),
  label: z.int(),
  copies: z.int().nullable(),
  copy: z.int(),
  width: z.int().nullable().describe('Dots'),
  height: z.int().nullable().describe('Dots'),
  density: z.int().describe('Dots per mm'),
  blank: z.boolean().nullable().describe('Whether nothing is black'),
  problems: z.array(z.string()).describe('What is missing on the labels of this ZPL, or why there is no image'),
};

const shorten = (text) => (text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}...` : text);

function listProblems(errors) {
  const all = [...new Set(errors)];
  const left = all.length - MAX_PROBLEMS;
  return [...all.slice(0, MAX_PROBLEMS).map(shorten), ...(left > 0 ? [`There are ${left} more`] : [])];
}

/** Resolves to { facts, png, pixels, fields }: facts are those of drawn, and pixels is the decoded image. Without one, png is null. */
export async function drawLabel({ zpl, paper, label, copy, time }, printer) {
  const { labels, errors } = await printer.listLabels(zpl, paper, { time });
  const chosen = labels[label - 1];
  const facts = {
    labels: labels.length,
    label,
    copies: chosen?.copies ?? null,
    copy,
    width: null,
    height: null,
    density: paper.density,
    blank: null,
  };
  const without = (status, reasons) => ({
    facts: { status, ...facts, problems: listProblems(reasons) },
    png: null,
    fields: [],
  });
  if (!labels.length) return without('nothing_to_print', errors);
  if (!chosen || copy > chosen.copies) return without('label_not_found', errors);

  const printed = await printer.printLabel(chosen, paper, { copy, time });
  const reasons = [...errors, ...printed.errors];
  if (!printed.label) return without('not_rendered', reasons);
  const { image: png, fields } = printed.label;
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)]; // of the PNG header
  const pixels = readPixels(png);
  const found = { ...facts, width, height, blank: printer.isBlank(png, pixels) };
  return { facts: { status: 'rendered', ...found, problems: listProblems(reasons) }, png, pixels, fields };
}

/** The same as a text for the agent. */
export function describeDrawn({ status, labels, label, copies, copy, width, height, density, blank, problems }) {
  const which = `Label ${label} of ${labels}, copy ${copy} of ${copies}`;
  const notFound =
    label > labels
      ? `There is no label ${label}. The ZPL has ${labels}`
      : `There is no copy ${copy} of label ${label}. It has ${copies}`;
  const first = {
    rendered: `${which}: ${width} x ${height} dots at ${density} dots per mm${blank ? '. Nothing is black on it' : ''}`,
    nothing_to_print: 'The ZPL has no label to print',
    label_not_found: notFound,
    not_rendered: `${which} cannot be drawn`,
  }[status];
  return [`${first}.`, ...problems.map((problem) => `Problem: ${problem}`)].join('\n');
}
