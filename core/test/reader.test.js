const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { defaults, fields, readLabel, render } = require('..');
const zxing = require('../zxing');

const CODE_128 = '^FO200,100^BY2^BCN,80,N^FDPACK-42^FS';
const COVER = '^FO260,90^GB20,100,20^FS';

/** What is read from a label, without the places */
async function readBack(content, settings) {
  const zpl = `^XA^CI28${content}^XZ`;
  const { barcodes, unread } = await readLabel(await render(zpl, { ...defaults, ...settings }), fields(zpl));
  return { read: barcodes.map(({ type, data }) => `${type} ${data}`), unread };
}
const unreadable = (type, data) => ({ type, data, reason: 'unreadable' });

test('a barcode is read with its type, data and place', async () => {
  const zpl = `^XA${CODE_128}^XZ`;
  const { barcodes, unread } = await readLabel(await render(zpl, defaults), fields(zpl));
  assert.equal(barcodes.length, 1);
  const [{ x, y, ...barcode }] = barcodes;
  assert.deepEqual([barcode, unread], [{ type: 'code128', data: 'PACK-42' }, []]);
  assert.ok(Math.abs(x - 200) <= 2 && Math.abs(y - 100) <= 2, `${x},${y}`);
});

test('a barcode that is covered is unread', async () => {
  assert.deepEqual(await readBack(CODE_128 + COVER), { read: [], unread: [unreadable('code128', 'PACK-42')] });
  // Also when another one has the same data, or the bars that are left could be mistaken for it
  const twice = `${CODE_128}^FO200,300^BCN,80,N^FDPACK-42^FS`;
  assert.deepEqual(await readBack(twice), { read: ['code128 PACK-42', 'code128 PACK-42'], unread: [] });
  assert.deepEqual(await readBack(twice + COVER), {
    read: ['code128 PACK-42'],
    unread: [unreadable('code128', 'PACK-42')],
  });
  const other = '^FO200,300^BCN,80,N^FDPACK-421^FS';
  assert.deepEqual((await readBack(CODE_128 + COVER + other)).unread, [unreadable('code128', 'PACK-42')]);
});

test('a barcode with a white line through it is one barcode', async () => {
  const line = '^FO200,130^GB225,20,20,W^FS';
  assert.deepEqual(await readBack(`${CODE_128}${line}^FO60,300^BY2^B3N,N,80,N^FDBIN 7^FS^FO140,290^GB20,100,20^FS`), {
    read: ['code128 PACK-42'],
    unread: [unreadable('code39', 'BIN 7')],
  });
});

test('the check digit that the printer makes is read, not the one in the ZPL', async () => {
  const read = async (...codes) =>
    readBack(codes.map((code, i) => `^FO30,${50 + i * 150}^BY2^BCN,90,Y,N,N,D^FD(00)${code}^FS`).join(''));
  assert.deepEqual(await read('340123450000010016', '340123450000010017', '340123450000010010', '000123450000010010'), {
    read: [
      'code128 (00)340123450000010016',
      'code128 (00)340123450000010016',
      'code128 (00)340123450000010016',
      'code128 (00)000123450000010019',
    ],
    unread: [],
  });
});

test('the types are those of the fields', async () => {
  const cases = [
    ['^BEN,50^FD400638133393', 'ean13 4006381333931'],
    ['^BEN,50^FD003600029145', 'ean13 0036000291452'],
    ['^BUN,50^FD03600029145', 'upca 036000291452'],
    ['^B9N,50^FD1230000045', 'upce 012300000451'],
    ['^B3N,N,50^FDBIN 7', 'code39 BIN 7'],
    ['^BCN,50^FDMüller', 'code128 Müller'],
    ['^BCN,50,,,,A^FDÜ€>é', 'code128 Ü€>é'],
    ['^BCN,50^FH^FD>:M_C3_BC>8r>0', 'code128 Mü<GS>r>'],
    ['^BLN,50^FD12AB', 'logmars 12ABO'],
    ['^BKN,N,50^FD123456', 'codabar A123456A'],
    ['^B2N,50^FD12345', 'interleaved2of5 012345'],
    ['^BRN,1,2,1,50^FD0950110153000', 'gs1databar (01)09501101530003'],
    ['^BQN,2,5^FDQA,Zoë', 'qrcode Zoë'],
    ['^BXN,5,200,,,,_^FD_10109501101530003_110ABC', 'datamatrix (01)09501101530003(10)ABC'],
    [
      '^BD2^FH^FD002840100450000[)>_1E01_1D961Z12345678_1DUPSN_1E_04',
      'maxicode [)>\x1e01\x1d96100450000\x1d840\x1d002\x1d1Z12345678\x1dUPSN\x1e\x04',
    ],
  ];
  for (const [field, expected] of cases) {
    assert.deepEqual(await readBack(`^FO60,60^BY2${field}^FS`), { read: [expected], unread: [] }, field);
  }
});

test('Code 39 has the characters of the ZPL, also those that stand for others in extended Code 39', async () => {
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  const cases = [...'$%/+'].flatMap((sign) => [
    letters.slice(0, 13).map((letter) => sign + letter),
    letters.slice(13).map((letter) => sign + letter),
  ]);
  const settings = { width: '8', height: '3' };
  for (const text of ['PART/A1', '-12345678', ...cases.map((pairs) => pairs.join(''))]) {
    for (const [command, type, hasCheck] of [
      ['^B3N,N,50', 'code39', false],
      ['^B3N,Y,50', 'code39', true], // with a check character
      ['^BLN,50', 'logmars', true],
    ]) {
      const { read, unread } = await readBack(`^FO30,60^BY1^FD${text}${command}^FS`, settings);
      assert.equal(read.length, 1, text);
      assert.equal(read[0].slice(0, hasCheck ? -1 : undefined), `${type} ${text}`);
      assert.deepEqual(unread, []);
    }
  }
});

test('a barcode that the reader does not know is unsupported', async () => {
  assert.deepEqual(await readBack(`^FO60,300^B1N,N,50^FD123^FS${CODE_128}`), {
    read: ['code128 PACK-42'],
    unread: [{ type: 'code11', data: '123', reason: 'unsupported' }],
  });
  assert.deepEqual(await readBack('^FO60,60^A0N,30^FDText^FS'), { read: [], unread: [] });
});

test('very small barcodes and those in many directions are read, each once', async () => {
  const small = '^FO60,60^BXN,1,200^FDtest^FS';
  assert.deepEqual(await readBack(small + CODE_128), { read: ['datamatrix test', 'code128 PACK-42'], unread: [] });
  const turned = ['60,60^B7N', '60,200^B7R', '450,60^B7I', '450,300^B7B'].map((at) => `^FO${at},4,2,2^FDtest^FS`);
  assert.deepEqual(await readBack(turned.join('')), { read: Array(4).fill('pdf417 test'), unread: [] });
  const close = [100, 190, 280].map((y) => `^FO60,${y}^BY2^BCN,80,N^FDPACK-42^FS`);
  assert.deepEqual(await readBack(close.join('')), { read: Array(3).fill('code128 PACK-42'), unread: [] });
});

test('a barcode that is too close to another one is not read just because that one is known', async () => {
  const beside = (x) => `${CODE_128}^FO${x},100^BCN,80,N^FDOTHER^FS`; // the first one ends at 423
  assert.deepEqual((await readBack(beside(450))).unread, []);
  const { read, unread } = await readBack(beside(427));
  assert.equal(read.length + unread.length, 2);
  assert.ok(unread.length > 0);
});

test('a barcode in an image is read too, although the ZPL has no field for it', async () => {
  const png = fs.readFileSync(path.join(__dirname, 'labels', 'shipping.png'));
  const { barcodes, unread } = await readLabel(png, []);
  assert.ok(barcodes.some(({ data }) => data === '(00)340123450000010016'));
  assert.deepEqual(unread, []);
});

test('a reader that fails is an error, not a label without barcodes', async (t) => {
  const module = require.resolve('../check/reader');
  const [loaded, { loadZxing }] = [require.cache[module], zxing];
  t.after(() => {
    zxing.loadZxing = loadZxing;
    require.cache[module] = loaded;
  });
  const png = await render(`^XA${CODE_128}^XZ`, defaults);
  const failures = [
    [async () => [{ isValid: false, error: 'Out of memory' }], /^Error: The barcode reader failed: Out of memory$/],
    [() => Promise.reject(1234), /^Error: The barcode reader failed: unknown reason$/],
  ];
  for (const [readBarcodes, message] of failures) {
    zxing.loadZxing = async () => readBarcodes;
    delete require.cache[module];
    await assert.rejects(require('../check/reader').readLabel(png, []), message);
  }
});
