// The codes of ^FH for characters that are not ASCII
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { defaults, fields, render } = require('..');
const { toUtf8 } = require('../utf8-codes');

const text = (setup, data) => `^XA${setup}^FO20,20^A0N,40${data}^FS^XZ`;
const draw = (setup, data) => render(text(setup, data), defaults);
const HIGH = Array.from({ length: 128 }, (_, i) => `_${(i + 128).toString(16)}`);

test('codes print the characters of the character set', async () => {
  for (const [setup, codes, expected] of [
    ['', 'Stra_E1e _9C5 _F1 _82', 'Straße £5 ± é'], // code page 850
    ['^CI13', '_D5 _E9 _9E', 'ı Ú ×'],
    ['^CI27', '_80 _DF _E9', '€ ß é'], // Windows
    ['^CI31', '_8A _B9', 'Š ą'],
    ['^CI28', '_C3_A9', 'é'],
  ]) {
    assert.equal(fields(text(setup, `^FH^FD${codes}`))[0].data, expected);
    assert.deepEqual(await draw(setup, `^FH^FD${codes}`), await draw('^CI28', `^FD${expected}`), `${setup} ${codes}`);
  }
});

test('each code prints what fields tells', async () => {
  for (const setup of ['^CI0', '^CI27']) {
    for (let i = 0; i < HIGH.length; i += 16) {
      const codes = HIGH.slice(i, i + 16).join('x');
      const [{ data }] = fields(text(setup, `^FH^FD${codes}`));
      assert.deepEqual(await draw(setup, `^FH^FD${codes}`), await draw('^CI28', `^FD${data}`), `${setup} ${codes}`);
    }
  }
});

test('only such a text is changed, and the texts after it are read as before', () => {
  for (const zpl of ['^XA^FH^FD_41_7E^FS^XZ', '^XA^BXN,5^FH^FD_E1^FS^XZ', '^XA^CI6^FH^FD_E1^FS^XZ', '^XA^FD_E1^FS^XZ'])
    assert.equal(toUtf8(zpl), zpl);
  assert.equal(toUtf8('^XA^FH%^FD%E1_E1^FS^FDx^FS^XZ'), '^XA^FH%^CI28^FD%c3%9f_E1^FS^CI0^FDx^FS^XZ');
});
