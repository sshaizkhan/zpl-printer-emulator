const assert = require('node:assert/strict');
const test = require('node:test');
const defaults = { ...require('../core').defaults, path: '/labels' };
const { parseOldSettings } = require('./old-settings');

test('printers are taken over, the selected one first', () => {
  const saved = [
    { id: 'a', name: 'Zebra', port: '9100', isOn: true, path: null, zplPaperOut: 'false' },
    { id: 'b', name: 'Other', port: '9101', isOn: false, path: 'C:\\labels', width: '2', saveLabels: 'true' },
  ];
  const [first, second] = parseOldSettings({ printers: JSON.stringify(saved), activePrinterId: 'b' }, defaults);
  assert.deepEqual(first, { ...defaults, ...saved[1], saveLabels: true });
  assert.deepEqual(second, { ...defaults, ...saved[0], path: '/labels', zplPaperOut: false });
});

test('the settings of a single printer are taken over', () => {
  const items = { isOn: 'false', port: '9105', height: '3', path: 'null', keepTcpSocket: 'false', counter: '7' };
  const [printer, ...others] = parseOldSettings(items, defaults);
  assert.equal(others.length, 0);
  assert.match(printer.id, /^printer-/);
  const { isOn, port, height, path, keepTcpSocket, width } = printer;
  assert.deepEqual(
    { isOn, port, height, path, keepTcpSocket, width },
    { isOn: false, port: '9105', height: '3', path: '/labels', keepTcpSocket: false, width: '4' }
  );
});

test('a new app has no old settings', () => {
  assert.deepEqual(parseOldSettings({}, defaults), []);
});
