import { z } from 'zod';
import { paper, selection, zpl } from '../arguments.mjs';
import { describeDrawn, drawLabel, drawn } from '../draw.mjs';

export const renderLabel = {
  name: 'render_label',
  title: 'Draw a label',
  description:
    'Draws one label of ZPL as a PNG image, as a Zebra printer would print it. Use it to look at the layout. To find mistakes, validate_label needs fewer tokens, and only scan_barcodes tells what a barcode holds.',
  input: z.strictObject({ zpl, paper, ...selection }),
  output: z.strictObject(drawn),
  async run(args, { printer }) {
    const { facts, png } = await drawLabel(args, printer);
    return { result: facts, text: describeDrawn(facts), png };
  },
};
