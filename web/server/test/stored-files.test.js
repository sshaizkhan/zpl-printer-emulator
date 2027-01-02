// What is on drive E: survives a restart of the server
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../config-store');
const { createWebServer } = require('../server');

const FORM = '^XA^FO9,9^GB50,50,3^FS^ISE:FORM.GRF,N^FS^XZ';
const RECALL = '^XA^ILE:FORM.GRF^FS^XZ';

let folder;
beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-files-'))));
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

const start = () => {
  const store = createStore({ file: path.join(folder, 'config.json') });
  return { files: store.files, printers: createWebServer({ store }).printers };
};
const names = (printer) => printer.storedFiles.map(({ drive, name }) => `${drive}:${name}`);
const saved = () => fs.readdirSync(path.join(folder, 'stored-files'));

test('each printer has its files again after a restart, except those in RAM', async () => {
  const { printers, files } = start();
  const second = await printers.add('Second');
  await printers.first.print(`${FORM}~DGR:LOGO.GRF,1,1,FF`);
  await second.print('^XA^DFE:F.ZPL^FS^FO9,9^FN1^FS^XZ');
  await files.saving;

  const restarted = start();
  const first = restarted.printers.first;
  assert.deepEqual(names(first), ['E:FORM']);
  assert.deepEqual(names(restarted.printers.get(second.id)), ['E:F']);
  await first.print(RECALL);
  assert.deepEqual(first.renderErrors, []);
  assert.equal(first.labels.length, 1);

  await first.print('^XA^IDE:FORM.GRF^FS^XZ');
  restarted.printers.remove(second.id);
  await restarted.files.saving;
  assert.deepEqual(saved(), []);
  assert.deepEqual(names(start().printers.first), []);
});

test('many changes are written together, and checking writes nothing', async (t) => {
  const { printers, files } = start();
  await printers.first.inspect(FORM);
  assert.equal(files.saving, null);

  const write = t.mock.method(files, '_write');
  await printers.first.print(Array.from({ length: 50 }, (_, i) => `~DGE:A${i}.GRF,1,1,FF`).join(''));
  await files.saving;
  assert.equal(write.mock.callCount(), 1);
  assert.equal(names(start().printers.first).length, 50);
});

test('what could not be saved is saved a few seconds after it is possible, without another change', async (t) => {
  t.mock.method(console, 'error', () => {});
  const file = path.join(folder, 'stored-files');
  fs.writeFileSync(file, 'a file where the folder should be');
  const { printers, files } = start();
  const later = t.mock.method(global, 'setTimeout');
  await printers.first.print('~DGE:A.GRF,1,1,FF');
  await files.saving;
  assert.match(printers.first.currentStatus.saveErrors[0], /^Stored files not saved: E/);
  fs.rmSync(file);
  const [retry, ms] = later.mock.calls.at(-1).arguments;
  assert.ok(ms <= 10000);
  await retry();
  assert.equal(printers.first.currentStatus.saveErrors, undefined);
  assert.deepEqual(names(start().printers.first), ['E:A']);
});

test('a name never becomes a path', async () => {
  const { printers, files } = start();
  await printers.first.print('~DGE:../../EVIL.GRF,1,1,FF~DGE:/TMP/X.GRF,1,1,FF');
  files.save('../../evil', () => printers.first.storedFiles);
  await files.saving;
  assert.deepEqual(saved().sort(), ['..%2F..%2Fevil.json', 'printer-1.json']);
  assert.deepEqual(fs.readdirSync(folder), ['stored-files']);
});

test('broken files do not stop the server', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  fs.mkdirSync(path.join(folder, 'stored-files'));
  const file = path.join(folder, 'stored-files', 'printer-1.json');
  const good = { drive: 'E', name: 'A', extension: 'GRF', size: 1, zpl: '~DGE:A.GRF,1,1,FF' };
  for (const [content, expected] of [
    ['{"files":[{"dri', []],
    ['null', []],
    ['{"files":{}}', []],
    [JSON.stringify({ files: [null, 1, {}, { ...good, drive: 'R' }, { ...good, zpl: 1 }, good] }), ['E:A']],
  ]) {
    fs.writeFileSync(file, content);
    assert.deepEqual(names(start().printers.first), expected);
  }
  assert.equal(log.mock.callCount(), 3);

  // It is replaced by the next change, and a failure to save is only reported
  fs.writeFileSync(file, '{');
  const { printers, files } = start();
  await printers.first.print(FORM);
  await files.saving;
  assert.deepEqual(names(start().printers.first), ['E:FORM']);
  fs.rmSync(files.folder, { recursive: true });
  fs.writeFileSync(files.folder, '');
  await printers.first.print('~DGE:B.GRF,1,1,FF');
  await files.saving;
  assert.match(log.mock.calls.at(-1).arguments[0], /Failed to save the stored files of printer-1/);
});
