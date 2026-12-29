const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { deflateSync } = require('node:zlib');
const { VirtualPrinter, defaults, render } = require('..');
const { checksum } = require('../image-data');

const settings = { ...defaults, width: '2', height: '2' };
const draw = (zpl) => render(`^XA${zpl}^XZ`, settings);

// The edges of what is printed: [left, top, right, bottom], and whether a part of it is evenly gray.
// Letters only have gray dots at their edges, so an area of 4 x 3 of the same gray is a mistake.
function inspect(png) {
  const { width, height, data } = PNG.sync.read(png);
  const dot = (x, y) => data[(y * width + x) * 4];
  const box = [width, height, -1, -1];
  let striped = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const shade = dot(x, y);
      if (shade === 255) continue;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
      if (shade === 0 || x + 4 > width || y + 3 > height) continue;
      striped ||= [0, 1, 2].every((down) => [0, 1, 2, 3].every((right) => dot(x + right, y + down) === shade));
    }
  }
  return { box, striped };
}

async function assertText(zpl, expected) {
  const { box, striped } = inspect(await draw(zpl));
  assert.ok(!striped, `${zpl} has stripes`);
  const isClose = box.every((edge, i) => Math.abs(edge - expected[i]) <= 1);
  assert.ok(isClose, `${zpl} is drawn at ${box} instead of ${expected}`);
}

test('a T of font 0 that is 40 dots wide has no stripes, and stays where it is', async () => {
  const upright = [51, 50, 116, 80];
  for (const [font, box] of Object.entries({
    '^A0N,40': upright,
    '^A0N,40,40': upright,
    '^A0N,,40': upright,
    '^a0n,40': upright,
    '^A0,40': upright,
    '^CF0,40': upright,
    '^CF0,40^A0N,40': upright,
    '^CF0,60^A0N,40': upright,
    '^A0R,40': [61, 51, 91, 116],
    '^FWR^A0,40': [61, 51, 91, 116],
    '^FWR^CF0,40': [61, 51, 91, 116],
    '^A0I,40': [51, 61, 116, 91],
    '^A0B,40': [49, 51, 79, 116],
    '^A0N,20,40': [51, 50, 116, 65],
    '^A0N,31,40': [51, 50, 116, 73],
    '^A0N,33,40': [51, 50, 116, 75],
  })) {
    await assertText(`${font}^FO50,50^FDTest^FS`, box);
  }
  await assertText('^FT50,80^A0N,40^FDTest^FS', [51, 49, 116, 79]);
  await assertText('^MUM^FO6.25,6.25^A0N,5^FDTest^FS', upright);
  await assertText('^FO50,50^A0N,40^FH^FD_54est^FS', upright);
  await assertText('^FO50,50^A0N,40^FD\r\nTest', upright);
  await assertText('^FO50,50^A0N,40^SNTest,1,Y^FS', upright);
});

test('no height gives a T with stripes', async () => {
  for (let height = 1; height <= 200; height++) {
    const { box, striped } = inspect(await draw(`^FO50,50^A0N,${height},40^FDT^FS`));
    assert.ok(!striped, `^A0N,${height},40 has stripes`);
    // The H has the same height, and was always right. The nearest height without stripes can be 3 dots away.
    const { box: h } = inspect(await draw(`^FO50,50^A0N,${height},40^FDH^FS`));
    assert.ok(Math.abs(box[3] - h[3]) <= 3, `^A0N,${height},40 ends at ${box[3]} instead of ${h[3]}`);
  }
});

test('a T that is higher than 200 dots has no stripes', async () => {
  for (const height of [201, 220, 260, 300, 320]) {
    assert.equal(inspect(await draw(`^FO50,20^A0N,${height},40^FDT^FS`)).striped, false, height);
  }
});

test('other letters of font 0 have no stripes', async () => {
  for (const [letter, width] of Object.entries({ H: [75, 150], I: [195], l: [165] }).flatMap(([a, b]) =>
    b.map((c) => [a, c])
  )) {
    for (let height = 10; height <= 230; height += 11) {
      for (const field of ['^FD', '^FB400,2^FDa\\&', '^FPV^FDa']) {
        const zpl = `^FO5,5^A0N,${height},${width}${field}${letter}^FS`;
        assert.equal(inspect(await draw(zpl)).striped, false, zpl);
      }
    }
  }
});

test('a T at the start of any line has no stripes, and the lines stay where they are', async () => {
  const font = '^FO50,50^A0N,40';
  await assertText(`${font}^FB300,3^FDTe\\&Te\\&Te^FS`, [51, 50, 87, 160]);
  await assertText(`${font}^FB300,3,10,C^FDTe\\&Te\\&Te^FS`, [175, 50, 217, 181]);
  await assertText(`^MUM^FO6.25,6.25^A0N,5^FB37.5,3^FDTe\\&Te\\&Te^FS`, [51, 50, 87, 160]);
  await assertText(`${font}^FB90,2^FDaaaa Test^FS`, [51, 56, 122, 120]);
  await assertText(`${font}^FPV^FDaT^FS`, [51, 56, 69, 120]);
  // The difference must not add up with every line
  await assertText(`${font}^FPV^FDTaTaTa^FS`, [51, 50, 69, 280]);
  await assertText('^FO50,50^A0N,65,40^FPV^FDTaTa^FS', [51, 50, 69, 294]);
  const words = '^FDTe aaa Tab To Ta a Te^FS';
  for (const [zpl, bottom] of Object.entries({
    [`${font}^TBN,120,300${words}`]: 180,
    [`^FO50,50^A0N,65,40^TBN,120,300${words}`]: 261,
    [`^MUM^FO6.25,6.25^A0N,5^TBN,15,37.5${words}`]: 180,
  })) {
    const { box, striped } = inspect(await draw(zpl));
    assert.ok(!striped, `${zpl} has stripes`);
    assert.ok(Math.abs(box[3] - bottom) <= 1, `${zpl} ends at ${box[3]} instead of ${bottom}`);
  }
});

test('the height of other texts does not change', async () => {
  for (const [field, box] of Object.entries({
    '^A0N,40^FDHTest': [52, 50, 140, 80],
    '^A0N,40^FD Test': [62, 50, 128, 80],
    '^A0N,41^FDTest': [51, 50, 118, 81],
    '^A0N,40.4^FDTest': [50, 49, 66, 57], // Labelize ignores such a height
  })) {
    assert.deepEqual(inspect(await draw(`^FO50,50${field}^FS`)).box, box, field);
  }
  // The font of one field is not that of the next, and ^A only counts until ^FS
  const second = '^FO50,150^A0N,60^FDTest^FS';
  const image = inspect(await draw(`^FO50,50^A0N,40^FDTest^FS${second}`));
  assert.equal(image.box[3], inspect(await draw(second)).box[3]);
});

test('a T from a stored format has no stripes, and the ZPL of the label stays as it was', async () => {
  const printer = new VirtualPrinter({ ...settings });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  await printer.receive('^XA^DFR:T.ZPL^FS^FO50,50^A0N,40^FN1^FS^XZ^XA^XFR:T.ZPL^FS^FN1^FDTest^FS^XZ');
  assert.equal(inspect(labels[0].image).striped, false);
  assert.match(labels[0].zpl, /\^A0N,40/);
});

test('an image is the same as hexadecimal digits, in Base64 and compressed', async () => {
  const bytes = Buffer.from('ff818181818181ff'.repeat(4), 'hex');
  const encode = (name, data) => `:${name}64:${data.toString('base64')}:${checksum(data.toString('base64'))}`;
  const forms = [bytes.toString('hex'), encode('B', bytes), encode('Z', deflateSync(bytes))];
  const draws = (make) => Promise.all(forms.map(async (data) => (await render(make(data), settings)).toString('hex')));
  const [expected] = await draws((data) => `^XA^FO9,9^GFA,32,32,4,${data}^FS^XZ`);
  assert.deepEqual(new Set(await draws((data) => `^XA^FO9,9^GFA,32,32,4,${data}^FS^XZ`)), new Set([expected]));
  assert.deepEqual(
    new Set(await draws((data) => `~DGR:A.GRF,32,4,${data}\n^XA^FO9,9^XGR:A.GRF^FS^XZ`)),
    new Set([expected])
  );
  assert.deepEqual(
    new Set(await draws((data) => `~DYR:A,A,G,32,4,${data}\n^XA^FO9,9^XGR:A.GRF^FS^XZ`)),
    new Set([expected])
  );

  for (const data of forms.slice(1)) {
    const wrong = data.replace(/.{4}$/, '0000');
    await assert.rejects(
      draw(`^FO9,9^GFA,32,32,4,${wrong}^FS`),
      /checksum of the image data is [0-9A-F]{4}, but the ZPL has 0000/
    );
    const printer = new VirtualPrinter({ ...settings });
    const errors = [];
    printer.on('render-error', ({ message }) => errors.push(message));
    await printer.receive(`~DGR:A.GRF,32,4,${wrong}`);
    assert.match(errors[0], /^R:A\.GRF is not stored\. The checksum .* has 0000$/);
  }
});

test('a character that belongs to no image is ignored, and the label is printed', async () => {
  const image = (data) => `^FO9,9^GFA,32,32,4,${data}^FS`;
  const digits = 'ff818181818181ff'.repeat(4);
  const expected = await draw(image(digits));
  assert.deepEqual(await draw(image(`${digits.slice(0, 9)}.${digits.slice(9, 20)}-${digits.slice(20)}`)), expected);
  const dg = (data) => render(`~DGR:A.GRF,32,4,${data}^XA^FO9,9^XGR:A.GRF^FS^XZ`, settings);
  assert.deepEqual(await dg(digits.replace('ff', 'f.f')), await dg(digits));
});

test('retail barcodes get the number of digits that they have', async () => {
  const same = async (code, short, long) =>
    assert.deepEqual(await draw(`^FO60,9^${code}N,50^FD${short}^FS`), await draw(`^FO60,9^${code}N,50^FD${long}^FS`));
  await same('BE', '40063813339', '040063813339');
  await same('BE', '12345678901234567', '123456789012');
  await same('B8', '1', '0000001');
  await same('BU', '123456789012345', '12345678901');
  await assert.rejects(draw('^FO60,9^BEN,50^FD12a^FS'));
});
