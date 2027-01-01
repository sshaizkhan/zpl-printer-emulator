import { z } from 'zod';
import { HOLDS } from '../faults.mjs';

/** What a tool for printers can answer besides the codes of all tools. */
export const codes = ['not_found'];

export const WRITES = { readOnlyHint: false, destructiveHint: false };

const MAX_TEXT = 1000; // characters of a result for the agent

export const printerId = z.string().describe('From create_printer');
export const after = z.int().min(0).describe('The cursor before the labels that count');
export const job = z.int().min(1).optional().describe('Only labels of this job');
export const waitMs = (value) => z.int().min(0).max(50000).default(value);

export const state = z.enum(['accepted', 'held', 'printed', 'failed', 'cancelled', 'nothing_to_print']);
export const heldBy = z.array(z.enum(HOLDS));

/** What the status of a printer has, see session.mjs. */
export const status = {
  cursor: z.int().describe('Of the last printed label'),
  lastJob: z.int(),
  waiting: z.int().describe('Labels that are not printed yet'),
  heldBy,
  faults: z.array(z.string()),
  labelsLeft: z.int().nullable().describe('On the roll. null is an endless one'),
  full: z.boolean(),
};

export const describeStatus = ({ cursor, waiting, heldBy: holds, labelsLeft, faults }) =>
  [
    `Cursor ${cursor}, ${waiting} waiting`,
    holds.length ? `held by ${holds.join(', ')}` : 'not held',
    ...(faults.includes('no_reply') ? ['no replies over TCP'] : []),
    ...(labelsLeft === null ? [] : [`${labelsLeft} left on the roll`]),
  ].join(', ');

/** The lines as one text that is not too long. */
export function toText(lines) {
  const text = lines.join('\n');
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 3)}...` : text;
}
