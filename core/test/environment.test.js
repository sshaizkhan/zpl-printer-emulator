const assert = require('node:assert/strict');
const { test } = require('node:test');
const { defaults, readEnvironment } = require('..');

test('environment variables replace settings', () => {
  const settings = readEnvironment(
    { WIDTH: '50', UNIT: '3', HEIGHT: '', IS_ON: 'true', KEEP_TCP_SOCKET: 'false', SAVE_LABELS: 'yes', PATH: '/bin' },
    defaults
  );
  assert.deepEqual(settings, { ...defaults, width: '50', unit: '3', isOn: true, keepTcpSocket: false });
});

test('the unit can have its name', () => {
  assert.equal(readEnvironment({ UNIT: 'mm' }, defaults).unit, '3');
  assert.equal(readEnvironment({}, defaults).unit, '1');
});
