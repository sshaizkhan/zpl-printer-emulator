const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const { VirtualPrinter, defaults, fields } = require('..');
const { Prefixes } = require('../prefixes');

const normalize = (text, prefixes = new Prefixes()) => prefixes.normalize(text).zpl;

function createPrinter(configs) {
  const printer = new VirtualPrinter({ ...defaults, width: '4', height: '2', ...configs });
  printer.labels = [];
  printer.messages = [];
  printer.on('label', (label) => printer.labels.push(label));
  printer.on('command', ({ command, message }) => printer.messages.push(`${command} ${message}`));
  printer.on('render-error', (error) => printer.messages.push(error.message));
  printer.texts = () => printer.labels.map(({ zpl }) => fields(zpl).map(({ data }) => data));
  return printer;
}

test('ZPL is written with the usual characters', () => {
  for (const [text, expected] of Object.entries({
    // From Zebra's programming guide
    '^XA^CC//XZ': '^XA^CC^^XZ',
    '~CC//XA/JUS/XZ': '~CC^^XA^JUS^XZ',
    '^XA^CT+^XZ+HS': '^XA^CT~^XZ~HS',
    '^XA^CD;^FO10;10^GB10;10;3^XZ': '^XA^CD,^FO10,10^GB10,10,3^XZ',

    'CT~~CD,~CC^~CT~^XA^FDa~b^FS^XZ': 'CT~~CD,~CC^~CT~^XA^FDa~b^FS^XZ', // as sent by drivers
    '^XA^FDone^cc//FS/XZ': '^XA^FDone^cc^^FS^XZ', // it ends the data
    '^CC/^XA/XA^FO1,1/FDx/XZ': '^CC^ XA^XA FO1,1^FDx^XZ', // the old character is only text
    '^CD;^FO10,90': '^CD,^FO10 90',
    '^CC/^CT+/CC~~CT^~XA^HS': '^CC^ CT+^CC^^CT~^XA~HS', // swapped
    '^CC/^': '^CC^ ',
    '^CC': '^CC',
    '^CC\n^XA': '^CC\n^XA',

    // Data keeps what only means something by default
    '^CC//FDa^b_c~d/FS': '^CC^^FH^FDa_5Eb_5Fc~d^FS',
    '^CC//FDa_b;c,d/FS': '^CC^^FDa_b;c,d^FS',
    '^CC//FH/FD_41^/FS/FD^_/FS': '^CC^^FH^FD_41_5E^FS^FH^FD_5E_5F^FS',
    '^CC//FH#/FD#41^_/FS': '^CC^^FH#^FD#41#5E_^FS',
    '^CT+^FDa~HS+b^FS': '^CT~^FH^FDa_7EHS~b^FS', // the new character ends the data
    '^FDa~CC/ b/FS': '^FDa~CC^ b^FS',
    '^CT+^FXa~b+HS^FS': '^CT~^FXa b~HS^FS',
    '^CC//FX a^b,c/FS': '^CC^^FX a b,c^FS',

    // Commas belong to the data of an image, and binary images can contain anything
    '^CD;^GFA;8;8;1;FF,F;F^FS': '^CD,^GFA,8,8,1,FF,F;F^FS',
    '^CD;~DGR:A.GRF;8;1;FF,F': '^CD,~DGR:A.GRF,8,1,FF,F',
    '^GFB,6,6,1,^CC/~^^XA^CC//XZ': '^GFB,6,6,1,^CC/~^^XA^CC^^XZ',

    '^CD;! U1 setvar "device.location" "a;b"\r\n^FO1;2': '^CD,! U1 setvar "device.location" "a;b"\r\n^FO1,2',
  })) {
    assert.equal(normalize(text), expected, text);
  }
});

test('the characters stay for what is sent next, and are saved and reset like a setting', () => {
  const prefixes = new Prefixes();
  normalize('^CC/', prefixes);
  assert.equal(normalize('/CD;/FO1;2', prefixes), '^CD,^FO1,2');
  assert.equal(normalize('/JUS/CC!', prefixes), '^JUS^CC^');
  assert.equal(normalize('!FO1;2~JR/FO3;4', prefixes), '^FO1,2~JR^FO3,4');
  assert.equal(normalize('/JUF^FO1,2^JUR/FO3;4', prefixes), '^JUF^FO1,2^JUR^FO3,4');
  normalize('/JUF^JUS', prefixes);
  assert.equal(normalize('^FO1,2/;~JR^FO1,2', prefixes), '^FO1,2/;~JR^FO1,2');
});

test('labels print with other characters until they are changed back', async () => {
  const [printer, usual] = [createPrinter(), createPrinter()];
  await printer.receive('^XA^CC/ /CD;/FO20;30/A0N;50/FDa^b_c/FS/XZ');
  await printer.receive('/XA/FO20;30/BCN;60/FD12/FS/PQ2/XZ^XA^FO9,9^FDno^FS^XZ/CC^^CD,');
  await printer.receive('^XA^FO9,9^FDagain^FS^XZ');
  assert.deepEqual(printer.texts(), [['a^b_c'], ['12'], ['12'], ['again']]);
  await usual.receive('^XA^FO20,30^A0N,50^FH^FDa_5Eb_c^FS^XZ^XA^FO20,30^BCN,60^FD12^FS^XZ');
  assert.ok(printer.labels[0].image.equals(usual.labels[0].image));
  assert.ok(printer.labels[1].image.equals(usual.labels[1].image));
  assert.deepEqual(printer.messages.slice(0, 1), ['^CC Commands now start with / or ~, and ; separates parameters']);
});

test('a change alone is told once', async () => {
  const printer = createPrinter();
  await printer.receive('~CC/');
  await printer.receive('/XA/CC//XZ');
  assert.deepEqual(printer.messages, ['^CC Commands now start with / or ~, and , separates parameters']);
});

test('a stored format prints whatever the characters were when it was stored', async () => {
  const printer = createPrinter();
  await printer.receive('~CC/~CD;/XA/DFR:T.ZPL/FS/FO9;9/FN1/FS/FO9;50/FDx^y/FS/XZ/CD,/CC^');
  await printer.receive('^XA^XFR:T.ZPL^FS^FN1^FDone^FS^XZ~CC!!XA!XFR:T.ZPL!FS!FN1!FD^two!FS!XZ');
  assert.deepEqual(printer.texts(), [
    ['one', 'x^y'],
    ['^two', 'x^y'],
  ]);
});

test('commands are answered with other characters, and ^HH reports them', async () => {
  const printer = createPrinter();
  let reply = '';
  await printer.receive('^XA^CC/ /CT+/CD;/XZ+HI/XA/HH/XZ', (data) => (reply += data));
  assert.match(reply, /^\x02ZPL-EMULATOR,/);
  assert.match(reply, /<\+> {2}2BH +CONTROL PREFIX\r?\n +<\/> {2}2FH +FORMAT PREFIX\r?\n +<;> {2}3BH +DELIMITER CHAR/);
  assert.equal(printer.labels.length, 0);

  reply = '';
  await printer.receive('~HI', (data) => (reply += data));
  assert.equal(reply, '');
});

test('a label with other characters that arrives slowly is printed once', async () => {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  const printer = createPrinter({ host: '127.0.0.1', port: String(port) });
  assert.equal(await printer.start(), null);
  const sock = net.connect(port, '127.0.0.1');
  sock.write('^XA^CC//FO9,9/FDslow');
  await new Promise((resolve) => setTimeout(resolve, 300));
  sock.write(' label/FS/XZ');
  await once(printer, 'label');
  sock.destroy();
  printer.stop();
  assert.deepEqual(printer.texts(), [['slow label']]);
});

test('checking finds mistakes after a change, at their place in the ZPL that was sent', async () => {
  const printer = createPrinter();
  const place = async (zpl) =>
    (await printer.check(zpl)).map(({ line, column, start, end }) => [line, column, zpl.slice(start, end)]);
  assert.deepEqual(await place('^XA^CC/ /CD;/FO9;9/A0N;30/FDa^b_c/FS/XZ'), []);
  const zpl = '^XA^CC/\n/FO9,9/FD^_^/FS/QQ\n/FO800,90/GB50,9,9/FS/XZ rest';
  assert.deepEqual(await place(zpl), [
    [2, 16, '/QQ'],
    [3, 1, '/FO800,90/GB50,9,9'],
    [3, 26, 'rest'],
  ]);
  assert.deepEqual(await place('^XA^FO9,9^FDx^FS^XZ'), []); // the printer has not changed
  await printer.receive('~CC/');
  assert.deepEqual(await place('/XA/FO9,9/FDx/FS/XZ'), []);
});

test('STX and ETX are ^XA and ^XZ, whatever the prefixes are', () => {
  const prefixes = new Prefixes();
  const { zpl, toOriginal } = prefixes.normalize('\x02^FO1,1^FDa\x03\x02^CC/^FDb\x03');
  assert.equal(zpl, '^XA^FO1,1^FDa^XZ^XA^CC^^FDb^XZ'.replace('^^FDb', '^ FDb'));
  assert.equal(toOriginal(zpl.lastIndexOf('^XA')), 12);
  assert.equal(normalize('\x02/FDc\x03', prefixes), '^XA^FDc^XZ');
  const bytes = '\x02^GFB,3,3,1,\x02\x03^^FS\x03';
  assert.equal(new Prefixes().readUntilChange(bytes).zpl, '^XA^GFA,3,3,1,02035E^FS^XZ');
});
