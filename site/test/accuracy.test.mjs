import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { compare, compareBarcodes } from '../accuracy/compare.mjs';
import { NOTES } from '../accuracy/notes.mjs';
import { judgeCommand } from '../accuracy/page.mjs';
import { variantsOf } from '../accuracy/variants.mjs';
import { GROUPS } from '../../web/client/src/examples/index.js';

const require = createRequire(new URL('../../core/index.js', import.meta.url));
const { PNG } = require('pngjs');
const { defaults, render } = require('.');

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

const shipping = readFileSync(new URL('../../core/test/labels/shipping.zpl', import.meta.url), 'utf8');
const print = (zpl) => render(zpl, { ...defaults, height: '2' });
const code128 = (data, more = '') => `^XA^FO60,60^BY2^BCN,80,N^FD${data}^FS${more}^XZ`;

test('another number in a barcode is found, although the labels look the same', async () => {
  const [ours, theirs] = [await print(shipping.replace('10016', '10023')), await print(shipping)];
  assert.equal(compare(ours, theirs).result, 'same');
  const barcodes = await compareBarcodes(ours, theirs, shipping);
  assert.equal(barcodes.result, 'other');
  assert.ok(barcodes.ours.some(([, data]) => data === '(00)340123450000010023'));
  assert.ok(barcodes.theirs.some(([, data]) => data === '(00)340123450000010016'));

  const label = { name: 'x', image: ours, zpl: shipping };
  await assert.rejects(
    judgeCommand({ id: 'code-128', labels: [label] }, () => theirs),
    /The barcodes of code-128 have other data than in Labelary/
  );
  // With an explanation, it is still not just the same
  const { result, data } = await judgeCommand({ id: 'units', labels: [label] }, () => theirs);
  assert.deepEqual([result, data], ['same', 'other']);
});

test('the data of barcodes is equal however it is encoded', async () => {
  const image = await print(shipping);
  assert.equal((await compareBarcodes(image, image, shipping)).result, 'equal');
  const [long, short] = [await print(code128('>:12345678')), await print(code128('>;12345678'))];
  assert.notDeepEqual(long, short);
  assert.equal((await compareBarcodes(long, short, code128('12345678'))).result, 'equal');
});

test('barcodes that are missing, unreadable or unknown are told apart', async () => {
  const [cover, text] = ['^FO100,50^GB20,100,20^FS', '^XA^FO60,60^A0N,40^FDText^FS^XZ'];
  const [one, twice] = [code128('PACK-42'), code128('PACK-42', '^FO60,220^BCN,80,N^FDPACK-42^FS')];
  const covered = code128('PACK-42', cover);
  const unknown = code128('PACK-42', '^FO60,220^B1N,N,80^FD123^FS');
  const judge = async (ours, theirs) => (await compareBarcodes(await print(ours), await print(theirs), ours)).result;
  assert.equal(await judge(twice, one), 'missing');
  assert.equal(await judge(covered, one), 'missing');
  assert.equal(await judge(covered, covered), 'unreadable');
  assert.equal(await judge(unknown, unknown), 'unsupported');
  assert.equal(await judge(text, text), null);
});

test('a difference needs an explanation, and an explanation a difference', async () => {
  const [same, moved] = [draw([BOX]), draw([[25, 20, 100, 40]])];
  const judge = (id, image) => judgeCommand({ id, labels: [{ name: 'x', image, zpl: '' }] }, () => same);
  assert.equal((await judge('box', same)).result, 'same');
  await assert.rejects(judge('box', moved), /box looks different from Labelary now/);
  assert.equal((await judge('units', moved)).note, NOTES.units);
  await assert.rejects(judge('units', same), /Remove its note/);
});

test('every barcode is compared in more sizes and directions', () => {
  const barcodes = GROUPS.filter(({ id }) => id.startsWith('barcodes')).flatMap(({ examples }) => examples);
  const without = barcodes.filter(({ id }) => !variantsOf(id).length).map(({ id }) => id);
  // MaxiCode has one size and direction, and Labelary does not draw the others
  assert.deepEqual(without, ['maxicode', 'codablock', 'code-49', 'tlc39']);
  assert.deepEqual(variantsOf('box'), []);
  assert.match(variantsOf('ean-13')[2].zpl, /\^FT60,400\^BY2\^BER,50\^FD/);
});
