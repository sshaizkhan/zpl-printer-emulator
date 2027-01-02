/** What write_labels reads has to be on the label as it was written, or be refused. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { LayoutError, compose } = require('../compose');
const { findSizes, findSplit } = require('../compose/parse');
const offline = require('../offline');
const { readLabel } = require('../check/reader');

const PAPER = { width: '4', height: '3', unit: '1', density: '8' };

/** What is printed of each label: { texts, barcodes, lines }, where lines is how many there are to write on */
async function print(layout, { paper = PAPER, ...options } = {}) {
  const { parseCsv, findTableEnd } = await import('../designer/csv.mjs');
  const readRows = (csv) => {
    const { columns, rows } = parseCsv(csv, { isStrict: true });
    return rows.map((row) => Object.fromEntries(columns.map((name, i) => [name, row[i]])));
  };
  const { zpl } = await compose(layout, paper, { readRows, findTableEnd, ...options });
  const written = zpl.split('^XZ');
  const labels = [];
  for (const job of (await offline.listLabels(zpl, paper)).labels) {
    const { label } = await offline.printLabel(job, paper);
    labels.push({
      texts: label.fields.filter(({ type }) => type === 'text').map(({ data }) => data.replace(/\n$/, '')),
      barcodes: (await readLabel(label.image, label.fields)).barcodes.map(({ data }) => data),
      lines: written[labels.length].match(/\^GB/g)?.length ?? 0,
    });
  }
  return labels;
}

const refuses = (layout, message, options) =>
  assert.rejects(print(layout, options), (err) => err instanceof Error && message.test(err.message));

test('the fields of a gs1-128 have the lengths that a scanner expects', async () => {
  for (const [data, message] of [
    ['(17)25010(11)0ABC', /\(17\) needs 6 digits, not 25010/],
    ['(17)2501012(10)ABC', /\(17\) needs 6 digits, not 2501012/],
    ['(17)250101(11)0ABC12', /\(11\) needs 6 digits, not 0ABC12/],
    ['(01)0950123456789(10)A', /\(01\) needs 14 digits/],
    ['(3102)00075', /\(3102\) needs 6 digits/],
    ['(101)23', /\(101\) is no identifier/], // a scanner reads (10)123
    ['(310)2000750', /\(310\) is no identifier/],
  ]) {
    await refuses(`A\n[gs1-128 ${data}]`, new RegExp(`Line 2: .*${message.source}`));
    await refuses(`[gs1-128 {code}]\n@data\ncode\n(10)A\n${data}`, new RegExp(`row 2: .*${message.source}`));
  }
  for (const data of [
    '(17)250101(10)ABC',
    '(10)ABC(21)XYZ',
    '(01)09501234567891(3102)000750(10)A1',
    '(410)9501234567891(402)12345678901234567(8200)https',
  ])
    assert.deepEqual(
      (await print(`[gs1-128 ${data}]`)).map(({ barcodes }) => barcodes),
      [[data]]
    );
});

test('the data of a barcode is not divided, whatever it looks like', async () => {
  for (const data of ['A___ B', 'A | B', 'A > B', 'A ## B', '> A', 'A____']) {
    for (const kind of ['qr', 'code128', 'code128 bare']) {
      const [{ barcodes }] = await print(`[${kind} ${data}]`);
      assert.deepEqual(barcodes, [data], `${kind} ${data}`);
    }
    assert.deepEqual(findSplit(`[qr ${data}]`), []);
    const [beside] = await print(`Lot ## 42 | [qr ${data}]`);
    assert.deepEqual(beside, { texts: ['Lot', '42'], barcodes: [data], lines: 0 });
    const [{ texts, barcodes }] = await print(`| Code | [qr ${data}] |`);
    assert.deepEqual([texts, barcodes], [['Code'], [data]]);
  }
  const [two] = await print('[qr A___ B] | [qr C|D]');
  assert.deepEqual(two.barcodes.sort(), ['A___ B', 'C|D']);
  const [form] = await print('Name ____ Date ____');
  assert.deepEqual(form, { texts: ['Name', 'Date'], barcodes: [], lines: 2 });
});

test('a barcode that is not closed is refused, and does not take the cell after it', async () => {
  for (const layout of [
    '[code128 LOT-1 | [code128 SN-2]',
    '[code128 A | Weight [kg]',
    '[qr ] | [qr A]',
    '[qr {a}]{b} | [qr {b}]\n@data\na,b\n1,2',
    '| [qr A | [qr B] |',
    '[qr A [___ B]',
    '[qr A] ____',
    '[ ] [qr A]',
    '[qr A] text',
  ])
    await refuses(layout, /^Line 1: a barcode needs a \] at its end, and a cell of its own/);
  for (const data of ['A [1] | B', 'A]B ___ C', 'A[1]']) {
    const [{ texts, barcodes }] = await print(`[qr ${data}] | Lot`);
    assert.deepEqual([texts, barcodes], [['Lot'], [data]]);
  }
});

test('a table in a layout keeps the line breaks in its quotes', async () => {
  for (const value of ['BOX1\r\nLINE2', 'BOX1\nLINE2', 'A\r\nB\nC\r\n\r\nD', 'A "1"\r\nB']) {
    for (const end of ['\n', '\r\n']) {
      const layout = ['[qr {id}]', '@data', 'id', `"${value.replaceAll('"', '""')}"`, '===', 'Last'].join(end);
      const [first, last] = await print(layout);
      assert.deepEqual([first.barcodes, last.texts], [[value], ['Last']], JSON.stringify(layout));
    }
  }
});

test('=== only starts a label outside of the quotes of a table', async () => {
  const texts = async (layout) => (await print(layout)).map((label) => label.texts);
  assert.deepEqual(await texts('{name}\n@data\nname\n"Fruit\n===\nA"\n===\nB'), [['Fruit', '===', 'A'], ['B']]);
  assert.deepEqual(await texts('{a}\n@data\na;b\n"x ""\n===\n"" y";2\nz;3\n===\nB\n===\nC'), [
    ['x "', '===', '" y'],
    ['z'],
    ['B'],
    ['C'],
  ]);
  assert.deepEqual(await texts('{a}\n@data\nsep=;\na;b\n1;"\n===\n"\n===\nB'), [['1'], ['B']]);
  // A quote within a value is a part of it
  assert.deepEqual(await texts('{size}\n@data\nsize\n5" pipe\n===\nB'), [['5" pipe'], ['B']]);
  await refuses('{a}\n@data\na\n"x\n===\nB', /row 1: a quote is not closed/);
  assert.deepEqual(
    findSplit('{a}\n@data\na\n"x\n===\nA > B"', () => 20),
    []
  );
});

test('names that each object of JavaScript has are texts', async () => {
  for (const text of ['constructor', 'toString', '__proto__', '[constructor ABC]', '[__proto__ A]', '[foo ABC]'])
    assert.deepEqual(await print(text), [{ texts: [text], barcodes: [], lines: 0 }]);
  assert.deepEqual(await print('{constructor}\n@data\nconstructor\nA'), [{ texts: ['A'], barcodes: [], lines: 0 }]);
  await assert.rejects(compose('[qrcode A]', PAPER), LayoutError);
});

test('a QR code alone fits on small paper at each density', async () => {
  for (const density of ['8', '12', '24']) {
    for (const data of ['ABC', 'https://test.example.com/50418']) {
      const [{ barcodes }] = await print(`[qr ${data}]`, { paper: { width: '2', height: '1', unit: '1', density } });
      assert.deepEqual(barcodes, [data], `${density} ${data}`);
    }
  }
});

test('a size that could be a part of the text of a bar is found, to tell it', () => {
  const layout =
    '^ !20mm pipe\n!20mm pipe | Text\n!40x20mm pipe\n!20mm # Text\n!max Text\n! 20mm pipe\n| !20mm pipe |\n!50%';
  assert.deepEqual(findSizes(layout), ['!20mm', '!20mm', '!40x20mm', '!max', '!50%']);
});
