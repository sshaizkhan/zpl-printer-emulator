const assert = require('node:assert/strict');
const { test } = require('node:test');
const rendering = require('../render');

const { render } = rendering;
const widths = []; // of the paper of each drawing
rendering.render = (zpl, size, options) => {
  widths.push(size.width);
  return render(zpl, size, options);
};
const { measureBarcode, readBarcode } = require('../compose/barcodes');

/** Measures a barcode, and returns its size and the papers that it was drawn on */
async function measure(kind, data) {
  widths.length = 0;
  const size = await measureBarcode(readBarcode(kind, data));
  return { ...size, papers: [...widths] };
}

test('a barcode is measured on small paper, and on larger paper only without room', async () => {
  // A Code 128 has 11 modules for each character, its start and its check, and 13 for its stop
  const modules = (length) => 11 * (length + 2) + 13;
  for (const [length, papers] of [
    [9, ['4']],
    [60, ['4', '15']],
  ]) {
    const measured = await measure('code128', 'K'.repeat(length));
    assert.deepEqual([measured.width, measured.papers], [modules(length), papers]);
  }
  const small = await measure('qr', 'PACK-1000');
  assert.deepEqual([small.width, small.below, small.papers], [21, 21, ['4']]);
  const large = await measure('qr', 'PACK-1000 '.repeat(120).trim());
  assert.equal(large.width, large.below);
  assert.deepEqual(large.papers, ['4', '15']);
});

test('a size that is known is not drawn again, and data that a kind cannot have is refused', async () => {
  assert.deepEqual((await measure('qr', 'PACK-1000')).papers, []);
  await assert.rejects(measure('code128', 'K'.repeat(400)), /a code128 cannot have the data K/);
});
