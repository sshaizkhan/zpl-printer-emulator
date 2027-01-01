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
