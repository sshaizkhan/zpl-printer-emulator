import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Printer } from '../src/printer.mjs';
import { toPrinter } from '../src/settings.mjs';

// The bundle, which must find its files without the packages
const printer = new Printer(fileURLToPath(new URL('../dist/worker.js', import.meta.url)));
after(() => printer.dispose());

const settings = toPrinter({ width: 2, height: 1, unit: 'in', density: 8, sizeFromZpl: true });
const label = (content) => `^XA${content}^XZ`;
const text = (data) => `^FO20,20^A0N,40^FD${data}^FS`;

test('prints the labels of a file', async () => {
  const { labels, errors, isCut } = await printer.print(label(text('A')) + label(`^PW300${text('B')}`), settings);
  assert.deepEqual(errors, []);
  assert.equal(isCut, false);
  assert.deepEqual(
    labels.map(({ texts, copies }) => [texts, copies]),
    [
      [['A'], 1],
      [['B'], 1],
    ]
  );
  const widths = labels.map(({ image }) => Buffer.from(image).readUInt32BE(16));
  assert.deepEqual(widths, [406, 300]);
});

test('tells that a printer does not print all of too many copies', async () => {
  const { labels, errors } = await printer.print(label(`^PQ99999999${text('A')}`), settings);
  assert.deepEqual(
    labels.map(({ copies }) => copies),
    [1000]
  );
  assert.deepEqual(errors, ['Only 1000 of 99999999 copies are printed']);
  // Why nothing is printed is more important
  const failed = await printer.print('^XA^PQ5000^FO9,9^BEN,50^FDabc^FS^XZ', settings);
  assert.match(failed.errors[0], /EAN-13/);
});

test('equal copies are shown once, and not too many labels', async () => {
  const copies = await printer.print(label(`^PQ7${text('A')}`), settings);
  assert.deepEqual(
    copies.labels.map((found) => found.copies),
    [7]
  );
  const serials = await printer.print(label('^PQ60^FO20,20^A0N,40^SN001,1,Y^FS'), settings);
  assert.equal(serials.labels.length, 50);
  assert.equal(serials.isCut, true);
});

test('a file that pauses the printer still gives all labels', async () => {
  const second = label(text('B'));
  for (const [zpl, expected] of [
    [label(`${text('A')}^PQ4,2`) + second, [4, 1]],
    [label(`${text('A')}^PQ4`) + second, [4, 1]],
    [`~PP${label(text('A'))}${second}`, [1, 1]],
    [`${label(text('A'))}~PP${second}~PP${label(text('C'))}`, [1, 1, 1]],
    [`~PP${label(text('A'))}~PS${second}~PP`, [1, 1]],
    [`${label(`${text('A')}^PQ9,2`)}${label(`${text('B')}^PQ3,1`)}`, [9, 3]],
  ]) {
    const { labels, errors, isCut } = await printer.print(zpl, settings);
    assert.deepEqual([labels.map(({ copies }) => copies), errors, isCut], [expected, [], false], zpl);
  }
  // Too many, with a pause after each
  const serials = await printer.print(label('^PQ60,1^FO20,20^A0N,40^SN001,1,Y^FS'), settings);
  assert.deepEqual([serials.labels.length, serials.isCut], [50, true]);
});

test('to save them, more labels can be printed, and it is known which ones are missing', async () => {
  const serials = label('^PQ60^FO20,20^A0N,40^SN001,1,Y^FS');
  assert.equal((await printer.print(serials, settings, 500)).labels.length, 60);
  const cut = await printer.print(serials + label(text('A')), settings, 50);
  assert.deepEqual([cut.labels.length, cut.isCut, cut.left], [50, true, 11]);

  const wrong = label('^FO20,20^BEN,40^FDletters^FS^PQ2');
  const same = label(text('A'));
  const { labels, failed, errors } = await printer.print(same + wrong + same + same, settings);
  assert.deepEqual(
    labels.map(({ number, copies }) => [number, copies]),
    [
      [1, 1],
      [3, 2],
    ]
  );
  assert.deepEqual(failed, [{ number: 2, message: errors[0] }]);
});

test('files do not know what others have stored', async () => {
  const stored = `^XA^DFR:A.ZPL^FS${text('Stored')}^XZ`;
  assert.equal((await printer.print(`${stored}^XA^XFR:A.ZPL^FS^XZ`, settings)).labels.length, 1);
  const { labels, errors } = await printer.print('^XA^XFR:A.ZPL^FS^XZ', settings);
  assert.equal(labels.length, 0);
  assert.match(errors[0], /A\.ZPL/);
});

test('mistakes are found, also with a scan of the barcodes', async () => {
  const zpl = label(`^QQ1^FO20,60^BY2^BCN,80,N^FD1234^FS^FO20,60^GB99,80,80^FS`);
  const found = await printer.check(zpl, settings);
  assert.ok(found.some(({ message, start }) => /no command \^QQ/.test(message) && start === 3));
  assert.ok(
    found.some(({ message }) => /scanner/.test(message)),
    JSON.stringify(found)
  );
});

test('a printer that has stopped starts again', async () => {
  const waiting = printer.print(label(text('A')), settings);
  printer.dispose();
  await assert.rejects(waiting, /stopped/);
  assert.equal((await printer.print(label(text('A')), settings)).labels.length, 1);
});

test('all licences are included', () => {
  for (const name of ['THIRD_PARTY.txt', 'labelize/LICENSE', 'zxing/LICENSE']) {
    assert.ok(readFileSync(new URL(`../dist/licenses/${name}`, import.meta.url)).length);
  }
});

test('a label without one of its barcodes is printed, and not missing', async () => {
  const zpl = label(`${text('A')}^FO20,200^BEN,60^FDABC^FS`);
  const { labels, failed, errors } = await printer.print(zpl, settings);
  assert.deepEqual([labels.map(({ number, texts }) => [number, texts]), failed], [[[1, ['A']]], []]);
  assert.match(errors[0], /^The barcode \^BE is not printed: /);
});
