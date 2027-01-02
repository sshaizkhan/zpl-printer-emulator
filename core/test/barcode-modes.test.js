// Barcodes that Labelize refuses or draws in another size
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { VirtualPrinter, defaults, readLabel, render } = require('..');
const { readInk } = require('../raster');

async function draw(zpl, density = '8') {
  const image = await render(`^XA${zpl}^FS^XZ`, { density, width: 4, height: 3, unit: '1' });
  const { rows, left, top } = readInk(PNG.sync.read(image));
  const { barcodes } = await readLabel(image, []);
  return { left, top, width: rows[0].length, height: rows.length, data: barcodes.map(({ data }) => data) };
}

test('MicroPDF417 holds up to 8 digits in mode 0, and MaxiCode has the modes 5 and 6', async () => {
  for (const digits of ['12345', '123456', '1234567', '12345678']) {
    for (const mode of [',0', ''])
      assert.deepEqual((await draw(`^FO50,50^BY2^BFN,6${mode}^FD${digits}`)).data, [digits]);
  }
  assert.deepEqual((await draw('^FO50,50^BY2^BFN,6^FH^FD_31_3234567')).data, ['1234567']);
  for (const mode of [4, 5, 6]) assert.deepEqual((await draw(`^FO50,50^BD${mode}^FDHELLO`)).data, ['HELLO']);
  const printer = new VirtualPrinter({ ...defaults });
  assert.deepEqual(await printer.check('^XA^FO50,50^BY2^BFN,6^FD123456^FS^FO50,200^BD5^FDHELLO^FS^XZ'), []);
});

test('^BU leaves out the check digit in its text, and keeps the other digits and the bars', async () => {
  // As at Labelary. The left side has another digit
  for (const [module, left, width, all] of [
    [1, 40, 105, 113],
    [2, 29, 211, 224],
    [3, 17, 318, 338],
    [4, 12, 418, 438],
  ]) {
    const [without, complete] = await Promise.all(
      ['N', 'Y'].map((digit) => draw(`^FO50,50^BY${module}^BUN,60,Y,N,${digit}^FD12345678901`))
    );
    assert.deepEqual([without.left, without.width], [left, width], `^BY${module}`);
    assert.ok(Math.abs(complete.width - all) < 5, `^BY${module}: ${complete.width}`);
    assert.deepEqual([without.data, without.top, without.height], [complete.data, complete.top, complete.height]);
  }
  const turned = await draw('^FO50,50^BY3^BUR,60,Y,N,N^FD12345678901');
  assert.deepEqual([turned.top, turned.height], [17, 318]);
});

test('retail codes as GS1 DataBar have a height of their own', async () => {
  for (const [parameters, data, height] of [
    ['7,2,1', '12345678901', 148],
    ['7,3,1,60', '12345678901', 222],
    ['9', '123456789012', 148],
    ['10,2', '1234567', 120],
    ['8,2', '1234567', 148],
  ]) {
    const { height: high, data: read } = await draw(`^FO50,50^BRN,${parameters}^FD${data}`);
    assert.deepEqual([high, read.length], [height, 1], parameters);
  }
  assert.equal((await draw('^MUM^FO5,5^BRN,7,2,1,5^FD12345678901')).height, 148);
  assert.equal((await draw('^FO50,50^BRN,7^FD12345678901', '12')).height, 222);
  assert.equal((await draw('^FO50,50^BRN,1,2,1^FD12345678901')).height, 66);
});

test('a MaxiCode that cannot be drawn without [)> tells so', async () => {
  const printer = new VirtualPrinter({ ...defaults });
  const messageOf = async (data) => (await printer.check(`^XA^FO30,30^BD3^FD${data}^FS^XZ`))[0]?.message;
  assert.match(await messageOf('002840AB1234ABC DEF'), /postal code must .*, with \[\)> right after it/);
  assert.equal(await messageOf('002840AB1234[)>ABC DEF'), undefined);
});
