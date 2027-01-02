const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PNG } = require('pngjs');
const { VirtualPrinter, defaults, render } = require('..');

async function scan(zpl, settings) {
  const printer = new VirtualPrinter({ ...defaults, width: '4', height: '3', ...settings });
  const problems = await printer.check(`^XA${zpl}^XZ`);
  return problems.map(({ severity, command, message }) => `${severity} ${command} ${message}`);
}

async function assertFound(zpl, ...expected) {
  const found = await scan(zpl);
  assert.equal(found.length, expected.length, [zpl, ...found].join('\n'));
  expected.forEach((pattern, i) => assert.match(found[i], pattern, zpl));
}

const CODE_128 = '^FO200,100^BY2^BCN,80,N^FDPACK-42^FS'; // up to x 424
const QR_CODE = '^FO200,100^BQN,2,4^FDQA,https://example.com^FS';

test('barcodes that a scanner can read have no problems', async () => {
  await assertFound(CODE_128);
  await assertFound(`${CODE_128}^FO170,60^GB285,160,3^FS`); // with room around it
  await assertFound(`^FO210,110^A0N,30^FDText^FS${CODE_128}`); // the bars below the text are enough
  for (const field of ['^BKN,N,50^FD4', '^B1N,N,50^FD123', '^BMN,A,50^FD123', '^BPN,N,50^FD12AF', '^BZN,40^FD12345']) {
    await assertFound(`^FO60,60${field}^FS`); // the reader does not know these
  }
});

test('something that is printed over a barcode is found', async () => {
  await assertFound(
    `${QR_CODE}^FO220,120^A0N,40^FDText^FS`,
    /^warning \^BQ A scanner cannot read it, .* printed over it$/
  );
  await assertFound(`${CODE_128}^FO260,90^GB20,100,20^FS`, /^warning \^BC .* printed over it$/);
  // Only the one that is covered, also when both have the same data
  await assertFound(`${CODE_128}^FO200,300^BCN,80,N^FDPACK-42^FS^FO260,290^GB20,100,20^FS`, /printed over it$/);
});

test('something that is too close to a barcode is found', async () => {
  const line = (x) => `^FO${x},90^GB3,100,3^FS`;
  await assertFound(`${CODE_128}${line(193)}`, /^warning \^BC .* too close\. Leave 20 dots free beside it$/);
  await assertFound(`${CODE_128}${line(177)}`);
  await assertFound(`^FO200,100^BXN,4,200^FDText^FS${line(197)}`, /^warning \^BX .* Leave 16 dots free beside it$/);
});

test('a barcode that is white on black is found', async () => {
  const black = '^FO160,60^GB400,200,200^FS';
  await assertFound(`${black}${CODE_128.replace('^FD', '^FR^FD')}`, /^warning \^BC It is white on black/);
  await assertFound(`${black}${QR_CODE.replace('^FD', '^FR^FD')}`, /^warning \^BQ It is white on black/);
});

test('an old kind of Data Matrix is found', async () => {
  await assertFound('^FO60,60^BXN,6^FDText^FS', /^warning \^FD Most scanners cannot read this old kind of Data Matrix/);
  await assertFound('^FO60,60^BXN,6,100^FDText^FS', /Set the quality to 200/);
});

test('bars and squares that are very thin are mentioned', async () => {
  await assertFound('^FO60,60^BY1^BCN,80^FDPACK-42^FS', /^info \^BC Its thinnest bars are 0\.13 mm wide/);
  await assertFound('^FO60,60^BQN,2,1^FDQA,Text^FS', /^info \^BQ Its squares are 0\.13 mm wide/);
  // ^BY counts for the fields after it, and dots are smaller on other printers
  await assertFound('^BY1^FO9,9^GB9,9^FS^FO60,60^BCN,80^FDPACK-42^FS', /0\.13 mm/);
  // In mm and inches too
  await assertFound('^MUM^BY0.125^FO9,9^BCN,10,N^FDPACK-42^FS', /^info \^BC Its thinnest bars are 0\.13 mm wide/);
  await assertFound('^MUM^FO9,9^BXN,0.125,200^FDText^FS', /^info \^BX Its squares are 0\.13 mm wide/);
  await assertFound('^MUM^BY0.25^FO9,9^BCN,10,N^FDPACK-42^FS');
  await assertFound('^MUM^BY1^FO9,9^BCN,10,N^FD1^FS');
  assert.match((await scan(CODE_128, { density: '24' }))[0], /^info \^BC Its thinnest bars are 0\.08 mm wide/);
  assert.deepEqual(await scan('^FO60,60^BD4^FDText^FS', { density: '24' }), []); // MaxiCode has one size
});

test('the reader can be loaded again after that has failed', async (t) => {
  const paths = [require.resolve('../check/scan'), require.resolve('../check/reader')];
  const zxing = require('../zxing');
  const { loadZxing } = zxing;
  const loaded = paths.map((path) => require.cache[path]);
  t.after(() => {
    zxing.loadZxing = loadZxing;
    paths.forEach((path, i) => (require.cache[path] = loaded[i]));
  });
  let calls = 0;
  zxing.loadZxing = () => (++calls === 1 ? Promise.reject(new Error('No connection')) : loadZxing());
  for (const path of paths) delete require.cache[path];
  const { scanBarcodes } = require('../check/scan');

  const field = { tokens: [{ code: 'BC', parameters: 'N,80' }] };
  const draw = () => render(`^XA${CODE_128}^XZ`, defaults);
  const scanAgain = () =>
    scanBarcodes({ fields: [field], visible: [field], canScan: () => true, draw, dpmm: 8, report: assert.fail });
  await assert.rejects(scanAgain(), /No connection/);
  await scanAgain();
  assert.equal(calls, 2);
});

test('barcodes with placeholders or other problems are not read', async () => {
  await assertFound(`${CODE_128.replace('PACK-42', '{{number}}')}^FO260,90^GB20,100,20^FS`);
  await assertFound('^FO760,100^BY2^BCN,80,N^FDPACK-42^FS^FO770,90^GB20,100,20^FS', /Cut off/);
});

test('a covered barcode is found when as many barcodes are read as there should be', async () => {
  // A part of the Code 39 is read above the Code 128, and another one below it
  const split = '^FO301,230^BY1^B3N,N,94,N^FD0153^FS^FO307,241^BY3^BCN,78,Y^FDAB61392692^FS';
  const found = await scan(split);
  assert.ok(
    found.some((problem) => /^warning \^BC A scanner cannot read it/.test(problem)),
    found.join('\n')
  );

  // The image has the QR code that is covered
  const [width, height] = [800, 200];
  const size = { width: width / 203, height: height / 203, unit: '1', density: '8' };
  const { data, width: row } = PNG.sync.read(await render(`^XA^FO0,0^BQN,2,4^FDQA,https://example.com^FS^XZ`, size));
  const bytes = Buffer.alloc(20 * 160);
  for (let y = 0; y < 160; y++)
    for (let x = 0; x < 160; x++) if (data[(y * row + x) * 4] < 128) bytes[y * 20 + (x >> 3)] |= 128 >> (x & 7);
  const image = `^FO500,50^GFA,3200,3200,20,${bytes.toString('hex')}^FS`;
  await assertFound(`${QR_CODE}${image}`);
  await assertFound(`${QR_CODE}^FO220,120^GB50,50,50^FS${image}`, /^warning \^BQ .* printed over it$/);
});

test('equal barcodes are no problem', async () => {
  await assertFound(`${CODE_128}^FO200,300^BCN,80,N^FDPACK-42^FS`);
});

test('a barcode too close to the edge of the label is found', async () => {
  const at = (x) => `^FO${x},50^BY3^B2N,80,N^FD12345678^FS`;
  await assertFound(at(40));
  await assertFound(at(22), /^warning \^B2 .* too close to the edge of the label\. Leave 30 dots free beside it$/);
  await assertFound('^FO0,50^BY2^BCN,80,N^FDPACK-42^FS'); // the reader needs less for the others
});

test('JSON and XML in a barcode are read, and only templates are not', async () => {
  const over = '^FO70,80^GB60,60,60^FS';
  for (const data of ['{"id":42}', '[{"a":{}}]', '<a id="7"/>', '<a><b>7</b></a>'])
    await assertFound(`^FO50,50^BQN,2,5^FDQA,${data}^FS${over}`, /^warning \^BQ .* printed over it$/);
  for (const data of ['{{id}}', '{id}', 'No {}', '{}', '${id}', '<id>', '<Order No>', '<%= id %>', '{"id":"{{id}}"}'])
    await assertFound(`^FO50,50^BQN,2,5^FDQA,${data}^FS${over}`);
  await assertFound('^FO50,50^BQN,2,5^FD{"id":42}^FS', /^warning \^FD The data of a QR code must start with/);
});
