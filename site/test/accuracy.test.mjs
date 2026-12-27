import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { compare } from '../accuracy/compare.mjs';
import { NOTES } from '../accuracy/notes.mjs';
import { judgeCommand } from '../accuracy/page.mjs';
import { variantsOf } from '../accuracy/variants.mjs';
import { GROUPS } from '../../web/client/src/examples/index.js';

const { PNG } = createRequire(new URL('../../core/index.js', import.meta.url))('pngjs');

/** A white label with black boxes: [x, y, width, height] */
function draw(boxes, height = 100) {
  const png = new PNG({ width: 200, height });
  png.data.fill(255);
  for (const [left, top, wide, high] of boxes)
    for (let y = top; y < top + high; y++)
      for (let x = left; x < left + wide; x++) png.data.fill(0, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
  return PNG.sync.write(png);
}
const BOX = [20, 20, 100, 40];

test('labels are the same up to two dots', () => {
  assert.equal(compare(draw([BOX]), draw([BOX])).result, 'same');
  const { result, offset } = compare(draw([BOX]), draw([[22, 20, 100, 40]]));
  assert.deepEqual([result, offset], ['same', 2]);
  assert.equal(compare(draw([]), draw([])).result, 'different'); // nothing was printed
});

test('up to a millimetre is a small difference', () => {
  assert.equal(compare(draw([BOX]), draw([[23, 20, 100, 40]])).result, 'small');
  assert.equal(compare(draw([BOX]), draw([[28, 20, 100, 40]])).result, 'small');
  assert.equal(compare(draw([BOX]), draw([[29, 20, 100, 40]])).result, 'different');
  assert.equal(compare(draw([BOX]), draw([])).result, 'different');
});

test('a missing letter is found, although all edges are in the same place', () => {
  const [left, letter, right] = [20, 60, 100].map((x) => [x, 20, 10, 16]);
  const { result, offset } = compare(draw([left, right]), draw([left, letter, right]));
  assert.deepEqual([result, offset], ['small', 0]);
});

test('labels of other lengths can be compared', () => {
  assert.equal(compare(draw([BOX], 80), draw([BOX])).result, 'same');
});

test('the overlay shows on which label a dot is', () => {
  const { data } = PNG.sync.read(compare(draw([[0, 0, 40, 9]]), draw([[20, 0, 40, 9]])).overlay);
  const colors = [10, 30, 50, 70].map((x) => data.subarray(x * 4, x * 4 + 3).join());
  assert.equal(new Set(colors).size, 4);
  assert.equal(colors[3], '255,255,255');
});

test('a difference needs an explanation, and an explanation a difference', () => {
  const [same, moved] = [draw([BOX]), draw([[25, 20, 100, 40]])];
  const judge = (id, image) => judgeCommand({ id, labels: [{ name: 'x', image }] }, () => same);
  assert.equal(judge('box', same).result, 'same');
  assert.throws(() => judge('box', moved), /box looks different from Labelary now/);
  assert.equal(judge('units', moved).note, NOTES.units);
  assert.throws(() => judge('units', same), /Remove its note/);
});

test('every barcode is compared in more sizes and directions', () => {
  const barcodes = GROUPS.filter(({ id }) => id.startsWith('barcodes')).flatMap(({ examples }) => examples);
  const without = barcodes.filter(({ id }) => !variantsOf(id).length).map(({ id }) => id);
  // MaxiCode has one size and direction, and Labelary does not draw the others
  assert.deepEqual(without, ['maxicode', 'codablock', 'code-49', 'tlc39']);
  assert.deepEqual(variantsOf('box'), []);
  assert.match(variantsOf('ean-13')[2].zpl, /\^FT60,400\^BY2\^BER,50\^FD/);
});
