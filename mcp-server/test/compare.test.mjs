/** Counts how often compare_labels decodes and makes an image, which is most of its work on a large label. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { readLimits } from '../src/limits.mjs';
import { createPrinter } from '../src/printer.mjs';
import { compareLabels } from '../src/tools/compare-labels.mjs';

const { PNG } = createRequire(new URL('../../core/compare.js', import.meta.url))('pngjs');
const order = (number) => `^XA^FO30,30^A0N,40^FDORDER ${number}^FS^XZ`;

test('each image is decoded once, and the differences are only drawn when they are asked for', async (t) => {
  const printer = createPrinter(readLimits({}));
  const read = t.mock.method(PNG.sync, 'read');
  const write = t.mock.method(PNG.sync, 'write');
  const compare = async (args) => {
    for (const { mock } of [read, write]) mock.resetCalls();
    const { result, png } = await compareLabels.run(
      compareLabels.input.parse({ paper: { width: 2, height: 1 }, ...args }),
      { printer }
    );
    return { result, png, reads: read.mock.callCount(), writes: write.mock.callCount() };
  };
  const args = { zpl: order(123), referenceZpl: order(234) };
  const counted = await compare(args);
  const drawn = await compare({ ...args, includeDiff: true });
  assert.deepEqual(counted.result, drawn.result);
  assert.equal(counted.result.verdict, 'different');
  assert.deepEqual([counted.png, counted.reads, counted.writes], [null, 2, 0]);
  assert.deepEqual([drawn.png.length > 0, drawn.reads, drawn.writes], [true, 2, 1]);

  const blank = await compare({ zpl: order(123), referenceZpl: '^XA^FO30,30^A0N,40^FD ^FS^XZ' });
  assert.deepEqual([blank.result.blank, blank.reads], [false, 2]);
});
