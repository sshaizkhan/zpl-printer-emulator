// The codes of ^FH for characters that are not ASCII
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { VirtualPrinter, defaults, fields, render } = require('..');
const { toUtf8 } = require('../character-sets');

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

test('^CI1 to ^CI12 print other characters for some of ASCII, in one text', async () => {
  const data = '# @ [ \\ ] ^ ` { | } ~'.replace('^', '_5E').replace('~', '_7E');
  for (const [charset, expected] of [
    [1, '# @ ⅓ ¢ ⅔ ^ ` ¼ ½ ¾ ~'],
    [2, '£ @ [ ¢ ] ^ ` { | } ~'],
    [3, 'ƒ § [ IJ ] ^ ` { ij } ~'],
    [4, '# @ Æ Ø Å ^ ` æ ø å ~'],
    [5, 'Ü É Ä Ö Å Ü é ä ö å ü'],
    [6, '# § Ä Ö Ü ^ ` ä ö ü ß'],
    [7, '£ à [ ç ] ^ ` é | ù è'],
    [8, '# à â ç ê î ô é ù è û'],
    [9, '£ § [ ç é ^ ù à ò è ì'],
    [10, '# § ¡ Ñ ¿ ^ ` { ñ ç ~'],
    [11, '£ É Ä Ö Ü ^ ä ë ï ö ü'],
    [12, '# @ [ ¥ ] ^ ` { | } ~'],
  ]) {
    const printed = await draw('^CI28', `^FH^FD${expected.replace('^', '_5E').replace('~', '_7E')}`);
    assert.ok((await draw(`^CI${charset}`, `^FH^FD${data}`)).equals(printed), `^CI${charset}`);
    // A block has two backslashes for one
    const block = await draw(`^CI${charset}^FB700,1`, `^FH^FD${data.replace('\\', '\\\\')}`);
    assert.ok(block.equals(printed), `^CI${charset} in a block`);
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

test('UTF-8 without ^CI28 is printed as other characters, as on a printer', async () => {
  for (const [setup, data, expected] of [
    ['', '^FDCafé £5', 'Caf├® ┬ú5'],
    ['', '^FH^FDCaf_C3_A9', 'Caf├®'],
    ['^CI13', '^FDMenü', 'Men├╝'],
    ['^CI27', '^FDCafé', 'CafÃ©'],
    ['^CI14', '^FDCafé', 'Caf├®'],
    ['^CI6', '^FD[é]', 'Ä├®Ü'],
    ['^CI6', '^FH^FD_7E_C3_A9', 'ß├®'],
    ['', '^FDC\\é', 'C¢├®'],
    ['^FB300,2', '^FDé\\&b', '├®\\&b'],
  ])
    assert.deepEqual(
      await draw(setup, data),
      await draw(`^CI28${setup.replace(/\^CI\d+/, '')}`, `^FD${expected}`),
      data
    );
  // What stands for bytes that were lost stays as it is
  assert.equal(fields(text('', '^FD\ufffd'))[0].data, '\ufffd');
});

test('lines and blocks have the size of a character, also in turned texts', async () => {
  const inkOf = async (field) => {
    const { width, height, data } = PNG.sync.read(await render(`^XA^CI28^FO0,0${field}^FS^XZ`, defaults));
    let ink = 0;
    for (let i = 0; i < width * height; i++) ink += data[i * 4] < 128;
    return ink;
  };
  assert.equal(await inkOf('^A0N,100^FD█'), 100 * 100);
  assert.equal(await inkOf('^A0N,100^FD▀'), 100 * 50);
  assert.equal(await inkOf('^A0N,200^FD│'), 12 * 200);
  assert.equal(await inkOf('^A0R,100^FD█▄'), 100 * 150);
  for (const character of '─│┌┐└┘├┤┬┴┼═║╔╗╚╝╠╣╦╩╬▀▄█░▒▓■‗') assert(await inkOf(`^A0N,50^FD${character}`), character);
  // The other letters stay the same beside them
  const both = await inkOf('^A0N,60^FDAbc® 5█');
  assert(Math.abs(both - 60 * 60 - (await inkOf('^A0N,60^FDAbc® 5'))) < 60); // one column, by where it starts
});

test('only texts are changed that need it, and those after them are read as before', () => {
  for (const zpl of ['^XA^FH^FD_41_7E^FS^XZ', '^XA^BXN,5^FH^FD_E1^FS^XZ', '^XA^CI28^FDé^FS^XZ', '^XA^FD_E1^FS^XZ'])
    assert.equal(toUtf8(zpl), zpl);
  assert.equal(toUtf8('^XA^FH%^FD%E1_E1%5E^FS^FDx^FS^XZ'), '^XA^FH%^CI28^FDß_E1%5E^FS^CI0^FDx^FS^XZ');
  assert.equal(toUtf8('^XA^CI0,21,36^FDé^FS^FD$^FS^XZ'), '^XA^CI0,21,36^CI28^FD├®^FS^CI0,21,36^FD$^FS^XZ');
});

test('a printed label with such a text gives a warning, once', async () => {
  const printer = new VirtualPrinter(defaults, { render: async () => Buffer.from('image') });
  const told = [];
  printer.on('command', (command) => told.push(command));
  const label = text('', '^FDCafé');
  await printer.receive(label.repeat(3));
  const message = '"é" is printed as "├®". Put ^CI28 before it to print it as UTF-8';
  assert.deepEqual(told, [{ command: '^FD', message, type: 'warning' }]);
  await printer.receive(text('^CI28', '^FDé') + text('', '^BQN,2,3^FDQA,é'));
  assert.equal(told.filter(({ type }) => type).length, 1);
  await printer.receive('^XA^CI0^XZ' + label);
  assert.equal(told.filter(({ type }) => type).length, 2);
  await printer.receive('^XA^FDa^FS^XZ' + text('', '^SN9é,1,N'));
  assert.equal(told.at(-1).command, '^SN');
});
