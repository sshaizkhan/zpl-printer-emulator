// ^JMB: each dot of the label is two dots wide and high on the paper
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { VirtualPrinter, defaults, readLabel, render } = require('..');

const settings = { ...defaults, density: '8', width: '2', height: '1', unit: '1' };
const TEXT = '^FO20,20^A0N,30^FDab^FS';

const dotsOf = (image) => {
  const { width, height, data } = PNG.sync.read(image);
  return { width, height, isDark: (x, y) => data[(y * width + x) * 4] < 128 };
};
const draw = async (zpl, own) => dotsOf(await render(`^XA${zpl}^XZ`, { ...settings, ...own }));

function assertDoubled(large, small, message) {
  assert.deepEqual([large.width, large.height], [406, 203], message);
  let dark = 0;
  for (let y = 0; y < large.height; y++) {
    for (let x = 0; x < large.width; x++) {
      const isDark = large.isDark(x, y);
      if (isDark) dark++;
      assert.equal(isDark, small.isDark(x >> 1, y >> 1), `${message} ${x},${y}`);
    }
  }
  assert.ok(dark > 100, message);
}

test('^JMB doubles all of a label', async () => {
  // 203 x 102 dots
  const half = { width: '1', height: '0.503' };
  for (const field of [
    TEXT,
    '^FO20,20^BY1^BCN,40,Y^FD12^FS',
    '^FO20,20^GB50,30,3^FS^FO30,30^GFA,2,2,1,F00F^FS',
    '^LH9,9^LT5^FT10,60^A0N,30^FDab^FS',
    '^POI^FO20,20^A0N,30^FDab^FS',
    '^MUM^FO2,2^A0N,4^FDab^FS',
  ]) {
    assertDoubled(await draw(`^JMB${field}`), await draw(field, half), field);
  }
});

test('^PW still has the dots of the printer, in the middle of the paper', async () => {
  const image = await draw('^PW200^JMB^FO0,0^GB300,9,9^FS');
  const dark = Array.from({ length: image.width }, (_, x) => x).filter((x) => image.isDark(x, 5));
  assert.deepEqual([dark.at(0), dark.at(-1)], [102, 301]);
});

test('^JM only counts before the first ^FS, and only with A or B', async () => {
  const rows = async (zpl) => {
    const image = await draw(zpl);
    return Array.from({ length: image.height }, (_, y) => (image.isDark(45, y) ? y : null)).filter((y) => y !== null);
  };
  const box = '^FO20,20^GB9,9,9^FS';
  const doubled = await rows(`^JMB${box}`);
  assert.equal(doubled.length, 18);
  for (const zpl of [`^jm b${box}`, `^FO20,20^JMB^GB9,9,9^FS`, `^JMB^JM${box}`, `^JMA^JMB${box}`, `^JMB${box}^JMA`])
    assert.deepEqual(await rows(zpl), doubled, zpl);
  for (const zpl of [box, `^JMA${box}`, `${box}^JMB`, `^JMB^JMA${box}`, `^JMX${box}`])
    assert.deepEqual(await rows(zpl), [], zpl);
});

test('^JM stays for the labels after it', async () => {
  const printer = new VirtualPrinter({ ...settings });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  await printer.receive(`^XA^JMB^XZ^XA${TEXT}^XZ^XA^JMA${TEXT}^XZ^XA${TEXT}^JMB^XZ^XA${TEXT}^XZ`);
  const { image: doubled } = (await print(`^JMB${TEXT}`))[0];
  const [{ image: plain }] = await print(TEXT);
  assert.deepEqual(
    labels.map(({ image }) => (image.equals(doubled) ? 'doubled' : image.equals(plain) ? 'plain' : '?')),
    ['doubled', 'plain', 'plain', 'plain']
  );
});

async function print(zpl, own) {
  const printer = new VirtualPrinter({ ...settings, ...own });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  await printer.receive(`^XA${zpl}^XZ`);
  return labels;
}

test('a barcode can be scanned, an image for later labels is doubled once, and a PDF is as large', async () => {
  const [{ image, fields }] = await print('^JMB^FO20,20^BY1^BCN,40,N^FDab^FS');
  assert.equal((await readLabel(image, fields)).barcodes[0].data, 'ab');

  const box = '^FO20,20^GB30,30,30^FS';
  const [, recalled] = await print(`^JMB${box}^ISR:A.GRF,N^FS^XZ^XA^ILR:A.GRF^FS`).then((labels) => [
    null,
    labels.at(-1),
  ]);
  assert.deepEqual(recalled.image, (await print(`^JMB${box}`))[0].image);

  const pdf = await render(`^XA^JMB${box}^XZ`, settings, { format: 'pdf' });
  assert.match(pdf.toString('latin1'), /\/Width 406\/Height 203/);
});
