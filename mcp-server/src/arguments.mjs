/** The parameters that several tools accept, see docs/mcp-contracts.md. */
import { z } from 'zod';

export const zpl = z.string().describe('The ZPL, as it is sent to a printer');

export const paper = z
  .strictObject({
    width: z.number().positive().default(4).describe('In the unit, at most 15 inches'),
    height: z.number().positive().default(6).describe('In the unit, at most 39 inches'),
    unit: z.enum(['in', 'cm', 'mm']).default('in'),
    density: z
      .union([z.literal(6), z.literal(8), z.literal(12), z.literal(24)], 'must be 6, 8, 12 or 24')
      .default(8)
      .describe('Dots per mm: 6 is 152 dpi, 8 is 203 dpi, 12 is 300 dpi, 24 is 600 dpi'),
  })
  .prefault({})
  .describe('The size of the label, and the density of the printer');

const PAPER = /^(\d+(?:\.\d+)?) ?x ?(\d+(?:\.\d+)?) ?(in|cm|mm)?(?:[ ,@]+(152|203|300|600) ?dpi)?$/i;
const DENSITIES = { 152: 6, 203: 8, 300: 12, 600: 24 };

/** The same in one short text, for the tools that are always there */
export const PAPER_TEXT = z
  .string()
  .refine((text) => PAPER.test(text.trim()), 'must be like 4x6in 203dpi')
  .describe('Such as 4x6in 203dpi');

/** The paper of such a text, as above */
export function readPaper(text) {
  const [, width, height, unit = 'in', dpi = 203] = PAPER.exec(text.trim());
  return { width: Number(width), height: Number(height), unit: unit.toLowerCase(), density: DENSITIES[dpi] };
}

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/;

// 30 February would be a day in March
function isTime(text) {
  const time = new Date(`${text}Z`);
  return TIME.test(text) && !Number.isNaN(time.getTime()) && time.toISOString().startsWith(text);
}

/** Which label of the ZPL is drawn, and when. */
export const selection = {
  label: z.int().min(1).default(1).describe('Which label of the ZPL, from 1'),
  copy: z.int().min(1).default(1).describe('Which copy of it, from 1. Only serial numbers differ'),
  time: z
    .string()
    .refine(isTime, 'must be a date and time such as 2026-01-31T14:30:00')
    .optional()
    .describe('What the clock fields (^FC) print, such as 2026-01-31T14:30:00. Without it, now'),
};
