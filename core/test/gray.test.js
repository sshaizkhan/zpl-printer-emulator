const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PNG } = require('pngjs');
const { readGray } = require('../gray');
const { render } = require('../render');

/** The first byte of each dot, as pngjs reads it */
const dotsOf = (png) => PNG.sync.read(png).data.filter((_, i) => i % 4 === 0);

test('each way to write a row is read like pngjs does', () => {
  const image = new PNG({ width: 31, height: 17 });
  for (let i = 0; i < image.data.length; i += 4) image.data.fill((i * i * 7) % 251, i, i + 3).fill(255, i + 3, i + 4);
  for (const filterType of [0, 1, 2, 3, 4]) {
    const png = PNG.sync.write(image, { colorType: 0, filterType });
    const { width, height, dots } = readGray(png);
    assert.deepEqual([width, height], [31, 17]);
    assert.ok(Buffer.from(dots).equals(Buffer.from(dotsOf(png))), `filter ${filterType}`);
  }
  const colored = PNG.sync.write(image, { colorType: 6 });
  assert.ok(Buffer.from(readGray(colored).dots).equals(Buffer.from(dotsOf(colored))));
});

test('a label is read like pngjs does', async () => {
  const png = await render('^XA^FO20,20^A0N,40^FDText^FS^FO20,80^GB90,40,9^FS^XZ', {
    density: '8',
    width: 2,
    height: 1,
    unit: '1',
  });
  assert.ok(Buffer.from(readGray(png).dots).equals(Buffer.from(dotsOf(png))));
});
