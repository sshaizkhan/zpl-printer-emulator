// The file with the settings of the printers
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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

test('there is a printer even if the file is damaged or has none', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  assert.equal(load('{"printers":[').at(0).port, '9200');
  assert.match(log.mock.calls[0].arguments[0], /Failed to load/);
  assert.equal(load('{"printers":[]}').at(0).port, '9200');
});

test('settings that cannot be saved do not stop the server', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  fs.writeFileSync(path.dirname(file), 'a file where the folder should be');
  createStore({ file }).save([{ id: 'a' }]);
  assert.match(log.mock.calls[0].arguments[0], /Failed to save/);
});
