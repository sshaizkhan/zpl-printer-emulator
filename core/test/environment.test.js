const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { defaults, parseSettings, readEnvironment } = require('..');
const { SERVER_VARIABLES } = require('../environment');

test('environment variables replace settings', () => {
  const settings = readEnvironment(
    { WIDTH: '50', UNIT: '3', HEIGHT: '', IS_ON: 'true', KEEP_TCP_SOCKET: 'false', SAVE_LABELS: '', PATH: '/bin' },
    defaults
  );
  assert.deepEqual(settings, { ...defaults, width: '50', unit: '3', isOn: true, keepTcpSocket: false });
});

test('the unit can have its name', () => {
  assert.equal(readEnvironment({ UNIT: 'mm' }, defaults).unit, '3');
  assert.equal(readEnvironment({}, defaults).unit, '1');
});

test('a value that is not valid is refused, with the variable and what it can be', () => {
  for (const [name, values, expected] of [
    ['TCP_DELAY', ['2s', '-1', '1.5', '60001'], 'a whole number between 0 and 60000'],
    ['MAX_WAITING_LABELS', ['many'], 'a whole number between 0 and 1000000'],
    ['ROLL_SIZE', ['endless'], 'a whole number between 0 and 1000000'],
    ['PORT', ['0', '99999', 'tcp'], 'a whole number between 1 and 65535'],
    ['FILETYPE', ['png', '4'], '1 (PNG), 2 (PDF) or 3 (raw ZPL)'],
    ['UNIT', ['MM', '5', 'constructor'], '1 (in), 2 (cm), 3 (mm) or 4 (pixels)'],
    ['DENSITY', ['203', '10'], '6, 8, 12 or 24'],
    ['WIDTH', ['4in', '4,5', '0', '-4', 'Infinity'], 'a number above 0'],
    ['SAVE_LABELS', ['yes', 'on', 'TRUE'], 'true or false'],
    ['KEEP_TCP_SOCKET', ['no'], 'true or false'],
  ]) {
    for (const value of values) {
      assert.throws(() => readEnvironment({ [name]: value }, defaults), {
        message: `${name} must be ${expected}, not "${value}"`,
      });
    }
  }
});

test('a size that cannot be printed is refused, in its unit', () => {
  const message = (variables) => {
    try {
      readEnvironment(variables, defaults);
      return null;
    } catch (err) {
      return err.message;
    }
  };
  assert.equal(
    message({ WIDTH: '100', HEIGHT: '150' }),
    'WIDTH must be above 0 and at most 15 inches, not 100. Is the unit right?'
  );
  assert.equal(message({ WIDTH: '100', HEIGHT: '150', UNIT: 'mm' }), null);
  assert.match(message({ HEIGHT: '991', WIDTH: '381', UNIT: 'mm' }), /^HEIGHT must be above 0 and at most 990\.6 mm/);
  assert.match(message({ HEIGHT: '0.001', UNIT: 'mm' }), /^HEIGHT must be above 0/);
  for (const [UNIT, WIDTH, HEIGHT] of [
    ['in', '15', '39'],
    ['cm', '38.1', '99.06'],
    ['mm', '381', '990.6'],
    ['4', '1440', '3744'],
  ])
    assert.equal(message({ UNIT, WIDTH, HEIGHT }), null);
});

test('numbers and switches are read as such', () => {
  const settings = readEnvironment({ TCP_DELAY: '20', ROLL_SIZE: '7', SAVE_LABELS: '1', IS_ON: '0' }, defaults);
  const { tcpDelay, rollSize, labelsLeft, saveLabels, isOn } = settings;
  assert.deepEqual([tcpDelay, rollSize, labelsLeft, saveLabels, isOn], [20, 7, 7, true, false]);
});

test('a value that was accepted before stays valid, in any type', () => {
  const old = { ...defaults, width: '16', height: 40, unit: 'mm', density: '10', profile: 'gone', tcpDelay: '2s' };
  const read = (changes, settings = old) => parseSettings(changes, settings, { accepted: old });
  assert.deepEqual(read({ width: 16, height: '40', unit: 'mm', density: 10, profile: 'gone', tcpDelay: '2s' }), {
    width: 16,
    height: '40',
    unit: 'mm',
    density: '10',
    profile: 'gone',
    tcpDelay: '2s',
  });
  // Back from another size, also from one with another unit
  const other = { ...old, width: '4', height: '2', unit: '1' };
  assert.deepEqual(read({ width: '16', height: 40, unit: 'mm' }, other), { width: '16', height: 40, unit: 'mm' });
  assert.throws(() => read({ width: '16' }, { ...other, height: '3' }), /width must be above 0 and at most 15 inches/);
  assert.throws(() => read({ width: '17' }), /width must be above 0/);
  for (const changes of [{ unit: 'cm' }, { density: '11' }, { profile: 'other' }, { tcpDelay: '3s' }]) {
    assert.throws(() => read(changes), undefined, JSON.stringify(changes));
  }
});

test('the variables of the server are all that it reads', () => {
  const folder = path.join(__dirname, '..', '..', 'web', 'server');
  const code = fs.readFileSync(path.join(folder, 'index.js'), 'utf8');
  const read = [...code.matchAll(/\benv\.([A-Z_]+)/g)].map(([, name]) => name);
  assert.ok(read.includes('LABELARY_URL'));
  for (const name of read) assert.ok(SERVER_VARIABLES.includes(name), name);
});
