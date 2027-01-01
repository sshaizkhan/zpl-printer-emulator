const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { comparePng, defaults, render } = require('..');

/** A white image. pixels are the colors of its first ones, as [red, green, blue, alpha]. */
function image(pixels = [], width = 10, height = 10) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  pixels.forEach((pixel, i) => png.data.set(pixel, i * 4));
  return PNG.sync.write(png);
}

const WHITE = image();
const BLACK = [0, 0, 0, 255];
const gray = (value) => [value, value, value, 255];
const differing = (...pixels) => comparePng(image(pixels), WHITE).differentPixels;

test('the same image matches', () => {
  assert.deepEqual(comparePng(image([BLACK]), image([BLACK])), {
    match: true,
    size: '10x10',
    expectedSize: '10x10',
    differentPixels: 0,
    differentPercent: 0,
    diff: null,
  });
});

test('the tolerance is the percentage of pixels that may differ', () => {
  const other = image([BLACK, BLACK]); // 2 of 100
  const { match, differentPixels, differentPercent } = comparePng(other, WHITE);
  assert.deepEqual([match, differentPixels, differentPercent], [false, 2, 2]);
  assert.equal(comparePng(other, WHITE, 2).match, true);
  assert.equal(comparePng(other, WHITE, 1.99).match, false);
  assert.equal(comparePng(image([BLACK, BLACK, BLACK]), WHITE, 2).match, false); // one pixel more
});

test('a pixel differs if its brightness does by more than 32', () => {
  assert.equal(differing(gray(255 - 32)), 0);
  assert.equal(differing(gray(255 - 33)), 1);
  assert.equal(differing([255, 255, 255 - 96, 255]), 0); // the mean of the three colors counts
  assert.equal(differing([255, 255, 255 - 99, 255]), 1);
});

test('transparent pixels are seen on white paper', () => {
  assert.equal(differing([0, 0, 0, 0]), 0);
  assert.equal(differing([0, 0, 0, 32]), 0);
  assert.equal(differing([0, 0, 0, 33]), 1);
});

test('the differences are red on a faded image', () => {
  const { diff } = comparePng(image([BLACK, BLACK]), image([BLACK]));
  const { width, height, data } = PNG.sync.read(diff);
  assert.deepEqual([width, height], [10, 10]);
  assert.deepEqual([...data.subarray(0, 12)], [191, 191, 191, 255, 255, 0, 0, 255, 255, 255, 255, 255]);
});

test('images of different sizes never match', () => {
  assert.deepEqual(comparePng(WHITE, image([], 20), 100), {
    match: false,
    size: '10x10',
    expectedSize: '20x10',
    differentPixels: null,
    differentPercent: null,
    diff: null,
  });
  assert.equal(comparePng(WHITE, image([], 5, 20), 100).match, false); // as many pixels
});

test('a reference that is damaged or no PNG is refused', () => {
  for (const reference of [Buffer.alloc(0), Buffer.from('not a png'), Buffer.alloc(100)]) {
    assert.throws(() => comparePng(WHITE, reference), /^Error: The reference is not a PNG file$/);
  }
  assert.throws(() => comparePng(WHITE, WHITE.subarray(0, 40)));
});

test('one shifted field of a label is found', async () => {
  const settings = { ...defaults, width: '2', height: '1' };
  const draw = (x) => render(`^XA^FO20,20^A0N,30^FDSame^FS^FO${x},80^GB50,20,20^FS^XZ`, settings);
  const [label, again, shifted] = [await draw(20), await draw(20), await draw(21)];
  assert.equal(comparePng(again, label).match, true);
  const { match, differentPixels, differentPercent } = comparePng(shifted, label);
  assert.deepEqual([match, differentPixels], [false, 40]); // both edges of the box, 20 dots high
  assert.equal(comparePng(shifted, label, differentPercent).match, true);
});

test('the fixtures that the HTTP API and the MCP server share have these results', async () => {
  const { paper, zpl, cases } = require('../../fixtures/compare.json');
  const { width, height, density } = paper;
  const label = await render(zpl, { ...defaults, width: `${width}`, height: `${height}`, density: `${density}` });
  for (const { id, reference, tolerance, result } of cases) {
    const { diff, ...others } = comparePng(label, Buffer.from(reference, 'base64'), tolerance);
    assert.deepEqual(others, result, id);
    assert.equal(diff === null, !result.differentPixels, id);
  }
});

test('without a diff, the counts are the same and no image is made', (t) => {
  const write = t.mock.method(PNG.sync, 'write');
  for (const [other, tolerance] of [
    [image([BLACK, BLACK]), 0],
    [image([BLACK, BLACK]), 2],
    [WHITE, 0],
    [image([], 9), 0],
  ]) {
    const { diff, ...counts } = comparePng(other, WHITE, tolerance);
    write.mock.resetCalls();
    assert.deepEqual(comparePng(other, WHITE, tolerance, { withDiff: false }), { ...counts, diff: null });
    assert.equal(write.mock.callCount(), 0);
  }
  assert.throws(() => comparePng(WHITE, Buffer.from('x'), 0, { withDiff: false }), /not a PNG/);
  assert.throws(() => comparePng(WHITE, WHITE.subarray(0, 50), 0, { withDiff: false }));
});
