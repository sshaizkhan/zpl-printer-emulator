// The file with the settings of the printers
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout } = require('node:timers/promises');
const { createStore } = require('../config-store');

let folder, file;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-config-'));
  file = path.join(folder, 'deep', 'config.json');
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

const load = (content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return createStore({ file, firstPrinter: { port: '9200' } }).load();
};

test('the first printer has the settings of the environment', () => {
  const [printer, ...others] = createStore({ file, firstPrinter: { port: '9200' } }).load();
  assert.deepEqual([printer.id, printer.port, others], ['printer-1', '9200', []]);
});

test('settings are read again, with the defaults of a newer version', () => {
  const store = createStore({ file, defaults: { path: '/labels' } });
  store.save([{ id: 'a', port: '1' }]);
  const [printer] = store.load();
  assert.deepEqual([printer.id, printer.port, printer.path], ['a', '1', '/labels']);
});

test('the single printer of version 4 is taken over', () => {
  const [printer] = load('{"port":"9300","density":"12"}');
  assert.deepEqual([printer.id, printer.name, printer.port, printer.density], ['printer-1', 'Printer 1', '9300', '12']);
});

test('settings with an old name count under the new one', () => {
  const [printer] = load('{"printers":[{"id":"a","hqesRibbonNearEnd":true}]}');
  assert.deepEqual([printer.hqesNeedToCalibrateMedia, printer.hqesRibbonNearEnd], [true, undefined]);
});

test('there is a printer even if the file is damaged or has none', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  assert.equal(load('{"printers":[').at(0).port, '9200');
  assert.match(log.mock.calls[0].arguments[0], /Failed to load/);
  assert.equal(load('{"printers":[]}').at(0).port, '9200');
});

test('settings that cannot be saved do not stop the server', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  fs.writeFileSync(path.dirname(file), 'a file where the folder should be');
  const store = createStore({ file });
  store.save([{ id: 'a' }]);
  assert.match(log.mock.calls[0].arguments[0], /Failed to save/);
  assert.match(store.saveError, /^Settings not saved: E/);
  fs.rmSync(path.dirname(file));
  store.save([{ id: 'a' }]);
  assert.equal(store.saveError, null);
});

test('a write that fails leaves the old file as it was', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const store = createStore({ file });
  store.save([{ id: 'a' }, { id: 'b' }]);
  const before = fs.readFileSync(file, 'utf8');
  const { writeFileSync } = fs;
  // A full disk takes a part of the data
  const full = t.mock.method(fs, 'writeFileSync', (name, text) => {
    writeFileSync(name, text.slice(0, 20));
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  });
  store.save([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  assert.match(log.mock.calls[0].arguments[1], /ENOSPC/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['config.json']);

  full.mock.restore();
  store.save([{ id: 'c' }]);
  assert.deepEqual(
    store.load().map(({ id }) => id),
    ['c']
  );
});

test('a file that cannot be read is kept under another name', async (t) => {
  t.mock.method(console, 'error', () => {});
  const store = createStore({ file });
  const damaged = ['{"printers":[{"id":"a"', '{"printers":[{"id":"b"'];
  for (const content of damaged) {
    load(content);
    store.save([{ id: 'c' }]);
    await setTimeout(5); // the name has the time
  }
  assert.deepEqual(
    store.load().map(({ id }) => id),
    ['c']
  );
  const kept = fs.readdirSync(path.dirname(file)).filter((name) => name !== 'config.json');
  assert.deepEqual(kept.map((name) => fs.readFileSync(path.join(path.dirname(file), name), 'utf8')).sort(), damaged);
});

test('a file that cannot be replaced is written in place', { skip: process.platform === 'win32' }, (t) => {
  const store = createStore({ file });
  const target = path.join(folder, 'elsewhere.json');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(target, '{}');
  fs.symlinkSync(target, file);
  store.save([{ id: 'a' }]);
  assert.equal(fs.lstatSync(file).isSymbolicLink(), true);
  assert.equal(JSON.parse(fs.readFileSync(target, 'utf8')).printers[0].id, 'a');

  // Docker can mount a single file, which nothing can be renamed to
  t.mock.method(fs, 'renameSync', () => {
    throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
  });
  store.save([{ id: 'b' }]);
  assert.equal(store.load()[0].id, 'b');
  t.mock.method(console, 'error', () => {});
  load('{"printers":[');
  assert.equal(fs.readdirSync(path.dirname(file)).filter((name) => name.includes('damaged')).length, 1);
});

const refuse = (code) => {
  throw Object.assign(new Error(`${code}: refused`), { code });
};

test('a file is written in place when nothing can be added to its folder', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const store = createStore({ file });
  store.save([{ id: 'a' }]);
  const { writeFileSync } = fs;
  for (const [i, code] of ['EACCES', 'EPERM', 'EROFS'].entries()) {
    const mock = t.mock.method(fs, 'writeFileSync', (name, ...args) =>
      name === fs.realpathSync(file) || name === file ? writeFileSync(name, ...args) : refuse(code)
    );
    store.save([{ id: `b${i}` }]);
    mock.mock.restore();
    assert.deepEqual([store.load()[0].id, store.saveError], [`b${i}`, null]);
  }
  assert.equal(log.mock.callCount(), 0);

  // Then no copy of a damaged file can be made either, and it is not overwritten
  fs.writeFileSync(file, '{"printers":[');
  t.mock.method(fs, 'renameSync', () => refuse('EACCES'));
  t.mock.method(fs, 'copyFileSync', () => refuse('EACCES'));
  store.load();
  store.save([{ id: 'c' }]);
  assert.match(store.saveError, /is damaged/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"printers":[');
});

test('the file keeps who can use it, and its links', { skip: process.platform === 'win32' }, (t) => {
  const store = createStore({ file });
  fs.mkdirSync(path.dirname(file));
  const target = path.join(folder, 'elsewhere.json');
  fs.symlinkSync('../elsewhere.json', file); // to nothing yet
  store.save([{ id: 'a' }]);
  assert.equal(JSON.parse(fs.readFileSync(target, 'utf8')).printers[0].id, 'a');

  const isRoot = process.getuid() === 0;
  if (isRoot) fs.chownSync(target, 1234, 2345);
  for (const mode of [0o600, 0o666]) {
    fs.chmodSync(target, mode);
    store.save([{ id: String(mode) }]);
    const stats = fs.statSync(target);
    assert.equal(stats.mode & 0o777, mode);
    if (isRoot) assert.deepEqual([stats.uid, stats.gid], [1234, 2345]);
    assert.equal(store.load()[0].id, String(mode));
  }
  assert.equal(fs.lstatSync(file).isSymbolicLink(), true);

  t.mock.method(console, 'error', () => {});
  fs.rmSync(file);
  fs.symlinkSync('config.json', file); // to itself
  store.save([{ id: 'b' }]);
  assert.match(store.saveError, /ELOOP/);
});
