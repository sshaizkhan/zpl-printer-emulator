const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { VirtualPrinter, defaults } = require('..');
const { tokenize: tokenizeForCheck } = require('../check/tokens');
const { groupFields, tokenize } = require('../tokens');

const LABELS = path.join(__dirname, 'labels');
const DRIVER_PREFIX = 'CT~~CD,~CC^~CT~';
const SAMPLES = {
  ...Object.fromEntries(
    fs
      .readdirSync(LABELS)
      .filter((file) => file.endsWith('.zpl'))
      .map((file) => [file, fs.readFileSync(path.join(LABELS, file), 'utf8')])
  ),
  'spaces before ^FS': '^XA^FO20,20^FDAB  ^FS^XZ',
  'line breaks': '\r\n^XA\r\n^FO20,\r\n20 \r\n^FDa\r\nb\r\n^FS\r\n^XZ\r\n',
  'tildes in data and comments': '^XA^FX a ~HS b^FO1,1^FD50~60 ~fo ~bc^FS^XZ',
  'codes of ^FH': '^XA^FO1,1^FH^FD_5E_7E é 😀^FS^XZ',
  'binary data': '^XA^FO1,1^GFB,9,9,1,^FS~HS,^X^FS^XZ',
  graphics: '~DGR:A.GRF,2,1,FF\n00\n~DYE:B,P,P,4,,:B64:AAAA:1234\n~DUE:C,2,FFFF^XA^FO1,1^GFA,2,2,1,FF\n00^FS^XZ',
  'changed prefixes': '^CC^^XA^CD,~CT~~CC/',
  'the commands of drivers': `${DRIVER_PREFIX}^XA^FD1^FS^XZ\n${DRIVER_PREFIX}\n^XA^FD2^FS^XZ`,
  'small letters': '^xa^fo1,1^a0n,30^fdx^fs^xz',
  'what is no command': 'text ^XA^ ^1 ~ ^FD^FS^XZ text',
  'no ^FS and no ^XZ': '^XA^FO1,1^FDa^FO2,2^FDb',
};

const read = (zpl) => tokenize(zpl).map(({ name, parameters }) => [name, parameters]);
const texts = (zpl) => groupFields(tokenize(zpl)).map((field) => field.map(({ text }) => text).join(''));

for (const [name, zpl] of Object.entries(SAMPLES)) {
  test(`every character belongs to one token: ${name}`, () => {
    let end = 0;
    for (const token of tokenize(zpl)) {
      assert.equal(token.start, end);
      assert.equal(token.text, zpl.slice(token.start, token.end));
      assert.ok(token.text.endsWith(token.parameters));
      assert.equal(token.parameters.length, token.text.length - (token.name ?? '').length);
      end = token.end;
    }
    assert.equal(end, zpl.length);
    assert.equal(texts(zpl).join(''), zpl);
  });

  test(`the designer and the check find the same commands: ${name}`, async () => {
    const { tokenize: tokenizeForDesigner } = await import('../designer/parse.mjs');
    const starts = (tokens) => tokens.filter(({ code }) => code).map(({ code, start }) => [code, start]);
    assert.deepEqual(starts(tokenizeForDesigner(zpl)), starts(tokenizeForCheck(zpl)));
  });
}

test('names have capital letters, and parameters keep their spaces', () => {
  assert.deepEqual(read('^fo20,20^a@n,30^a0n^FDab  ^FS\r\n~hs'), [
    ['^FO', '20,20'],
    ['^A@', 'n,30'],
    ['^A', '0n'],
    ['^FD', 'ab  '],
    ['^FS', '\r\n'],
    ['~HS', ''],
  ]);
});

test('the length of binary data only counts if a command follows it', () => {
  assert.deepEqual(read('^GFB,5,5,1,^FS~H^FS'), [
    ['^GF', 'B,5,5,1,^FS~H'],
    ['^FS', ''],
  ]);
  // Two bytes were read as one character
  assert.deepEqual(read('^GFB,5,5,1,abc\ufffd^FS^FDa^FS'), [
    ['^GF', 'B,5,5,1,abc\ufffd'],
    ['^FS', ''],
    ['^FD', 'a'],
    ['^FS', ''],
  ]);
});

test('a ~ starts no command of a label', () => {
  const { COMMANDS } = require('../check/commands');
  for (const code of 'A A@ BC BY CF CI CW FD FH FN FO FS FT FV GB GF GS IM LH LS LT MU PO PQ PW SF SN TB XA XG XZ'.split(
    ' '
  )) {
    assert.equal(tokenize(`~${code}`)[0].code, null, code);
  }
  for (const code of COMMANDS['~']) assert.equal(tokenize(`~${code}`)[0].code, code);
  assert.deepEqual(read('^FDa~FO2,2^FS'), [
    ['^FD', 'a'],
    ['~FO', '2,2'],
    ['^FS', ''],
  ]);
});

test('fields end at ^FS, and a graphic at the next position too', () => {
  assert.deepEqual(texts('^XA^CF0,30^FO1,1^FDa^FS^BCN^FO2,2^FT3,3^FDb^FO4,4^XZ'), [
    '^XA',
    '^CF0,30^FO1,1^FDa^FS',
    '^BCN^FO2,2^FT3,3^FDb^FO4,4',
    '^XZ',
  ]);
  assert.deepEqual(texts('^FO1,1^GB9,9^FO2,2^GB8,8^FO3,3^FDa^FO4,4^FN1^FS'), [
    '^FO1,1^GB9,9',
    '^FO2,2^GB8,8',
    '^FO3,3^FDa^FO4,4^FN1^FS',
  ]);
  assert.deepEqual(texts('^FO1,1^FDa~FO2,2^FS'), ['^FO1,1^FDa~FO2,2^FS']);
});

test('commands of the designer end before a line break, also after many of them', async () => {
  const { tokenize: tokenizeForDesigner } = await import('../designer/parse.mjs');
  const data = `a${'\n'.repeat(20000)}b`; // with an expression that goes back at each of them, this takes minutes
  assert.deepEqual(
    tokenizeForDesigner(`^FD${data}  \r\n \n^FS`).map(({ parameters, end }) => [parameters, end]),
    [
      [`${data}  `, data.length + 5],
      ['', data.length + 12],
    ]
  );
});

test('the commands of drivers can come before each label', async () => {
  const printer = new VirtualPrinter({ ...defaults });
  const label = `${DRIVER_PREFIX}\n^XA^FO50,50^A0N,30^FDa^FS^XZ\n`;
  assert.deepEqual(await printer.check(label + label), []);
});

test('changes of the prefixes stay as they are in tidy ZPL', async () => {
  const { beautify } = await import('../designer/format.mjs');
  assert.equal(
    beautify(`^XA^FD1^FS^XZ\n${DRIVER_PREFIX}^XA^FD2^FS^XZ`),
    `^XA\n^FD1^FS\n^XZ\n${DRIVER_PREFIX}\n^XA\n^FD2^FS\n^XZ\n`
  );
  assert.equal(beautify('^CC^^XA^FD1^FS^XZ'), '^CC^\n^XA\n^FD1^FS\n^XZ\n');
});
