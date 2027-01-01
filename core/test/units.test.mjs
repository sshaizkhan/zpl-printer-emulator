// A label has the same size in the settings, on the printer and in the web app
import assert from 'node:assert/strict';
import { test } from 'node:test';
import core from '../index.js';
import units from '../units.js';
import { describeLabelSize, labelSizeDots } from '../label-size.mjs';

const { VirtualPrinter, defaults } = core;
const { MAX_INCHES, dotsToInches, inchesToDots, labelSize } = units;

async function print(settings) {
  const printer = new VirtualPrinter({ ...defaults, ...settings });
  let label;
  printer.on('label', (printed) => (label = printed));
  await printer.receive('^XA^FO9,9^GB9,9^FS^XZ');
  const [width, height] = [16, 20].map((offset) => label.image.readUInt32BE(offset));
  return { inches: [label.width, label.height], dots: { width, height } };
}

test('96 pixels are an inch', async () => {
  const settings = { width: '384', height: '576', unit: '4', density: '8' };
  assert.deepEqual(await print(settings), { inches: [4, 6], dots: { width: 812, height: 1218 } });
  assert.deepEqual(labelSizeDots(settings), { width: 812, height: 1218 });
  assert.equal(describeLabelSize(settings), '384 x 576 px (101.6 x 152.4 mm)');
});

test('the web app has the dots of the printer, in every unit and density', async () => {
  for (const unit of ['1', '2', '3', '4']) {
    for (const density of ['6', '8', '12', '24']) {
      // Sizes whose dots are close to a whole number
      for (const [width, height] of [
        ['1', '3'],
        ['3.2', '4.8'],
        ['11', '2.4'],
      ]) {
        const settings = { width, height, unit, density };
        assert.deepEqual(labelSizeDots(settings), (await print(settings)).dots, JSON.stringify(settings));
      }
    }
  }
});

test('a size in dots stays the same in inches', () => {
  for (const density of [6, 8, 12, 24]) {
    for (const [side, inches] of Object.entries(MAX_INCHES)) {
      for (let dots = 1; dots <= inchesToDots(inches, density); dots++) {
        const size = { width: 1, height: 1, unit: '1', [side]: dotsToInches(dots, density) };
        assert.ok(size[side] <= inches);
        assert.equal(inchesToDots(labelSize(size)[side], density), dots, `${dots} dots at ${density} dots per mm`);
      }
    }
  }
});
