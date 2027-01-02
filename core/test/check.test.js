const { test } = require('node:test');
const assert = require('node:assert/strict');
const { VirtualPrinter, defaults } = require('..');

const createPrinter = (configs) =>
  new VirtualPrinter({ ...defaults, density: '8', width: '4', height: '2', unit: '1', ...configs });
const inLabel = (zpl) => `^XA${zpl}^XZ`;

// What is found, as "severity command message"
async function find(zpl, printer = createPrinter()) {
  return (await printer.check(zpl)).map(({ severity, command, message }) => `${severity} ${command} ${message}`);
}

const assertFound = (zpl, ...expected) => assertFoundOn(createPrinter(), zpl, ...expected);

async function assertFoundOn(printer, zpl, ...expected) {
  const found = await find(zpl, printer);
  assert.equal(found.length, expected.length, `${zpl}\n${found.join('\n')}`);
  expected.forEach((pattern, i) => assert.match(found[i], pattern, zpl));
}

test('UTF-8 in codes needs ^CI28 too', async () => {
  const field = '^FO10,10^A0N,30^FH^FDCaf';
  await assertFound(inLabel(`${field}_C3_A9^FS`), /^warning \^FD "é" is printed as "├®"\. Put \^CI28 before it/);
  for (const zpl of [`^CI28${field}_C3_A9^FS`, `${field}_82^FS`, '^FO9,9^BXN,5,200^FH^FD_C3_A9^FS'])
    await assertFound(inLabel(zpl));
});

test('characters that a font does not have are found in each character set', async () => {
  const field = '^FO50,50^A0N,40^FH^FD';
  const missing = /^warning \^FD Font 0 of the emulator does not have П р и\./;
  await assertFound(inLabel(`^CI28${field}При^FS`), missing);
  await assertFound(inLabel(`^CI33${field}_CF_F0_E8^FS`), missing);
  await assertFound(inLabel(`^CI27${field}_80_E9^FS`));
});

test('correct ZPL has no problems', async () => {
  for (const zpl of [
    inLabel('^CI28^FO50,50^A0N,60,60^FDCafé 1^FS'),
    'CT~~CD,~CC^~CT~\r\n^XA~TA000~JSN^LT0^MNW^MTT^PON^PMN^LH0,0^JMA^PR4,4~SD15^JUS^LRN^CI0^XZ\r\n',
    '^xa^fo10,10^by2^bcn,60,y,n^fd>;1234^fs^xz',
    inLabel('^FX A comment, with ~ and commas^FS^FO10,10^GB300,2,3^FS'),
    inLabel('^MUM^FO5.5,5^GB10,5,0.5^FS'),
    inLabel('^FO50,10^BEN,50^FD400638133393^FS^FO10,120^BQN,2,3^FDQA,https://example.com^FS'),
    inLabel('^FO10,10^A0N,30^FH^FD_5E_7E^FS^FO10,60^GFA,4,4,2,FF00FF00^FS'),
    inLabel('^FO10,10^GFB,4,4,2,^~^X^FS'),
    '~HS! U1 getvar "device.languages"\r\n~HQES',
    '~DGR:A.GRF,2,1,FFFF^XA^FO9,9^XGR:A.GRF,2,2^FS^XZ',
    '^XA^DFR:T.ZPL^FS^FO9,9^A0N,30^FN1^FS^XZ^XA^XFR:T.ZPL^FS^FN1^FDx^FS^XZ',
    '^XA^FO9,9^FDx^FS^ISR:F.GRF,N^XZ^XA^ILR:F.GRF^FS^FO9,50^FDy^FS^XZ',
  ]) {
    await assertFound(zpl);
  }
});

test('a ~ that ends the data is found', async () => {
  const cut = /^warning \^FD The data ends here\. To print a ~, write _7E and put \^FH before \^FD$/;
  for (const field of ['^BQN,2,5^FDQA,http://x/~joe', '^A0N,30^FDabout ~5 kg ~ ~x', '^A0N,30^FDa ~FO1,1 ~HS']) {
    await assertFound(inLabel(`^FO50,50${field}^FS`), cut);
  }
  await assertFound(inLabel('^FO50,50^A0N,30^FD~tilde^FS'), cut);
  await assertFound(`^CT+${inLabel('^FO50,50^A0N,30^FDa~b^FS')}`);
  await assertFound(`^CT+${inLabel('^FO50,50^A0N,30^FDa+b^FS')}`, cut);
  await assertFound(inLabel('^FO50,50^A0N,30^FH^FDa_7Eb^FS'));
  await assertFound(inLabel('^FO50,50^A0N,30^FDa^FS^FX b ~ c ~JA ~d^FS'));
  const zpl = inLabel('^FO9,9^FDa~b^FS');
  const [{ start, end }] = await createPrinter().check(zpl);
  assert.equal(start, zpl.indexOf('~'));
  assert.equal(end, start + 1);
});

test('problems have a position', async () => {
  const zpl = '^XA\r\n^FO50,50^QQ^FDé^FS\n^FO9,9^FDx^FS\n^XZ extra';
  const problems = await createPrinter().check(zpl);
  assert.deepEqual(
    problems.map(({ line, column, start, end }) => [line, column, zpl.slice(start, end)]),
    [
      [2, 9, '^QQ'],
      [2, 12, '^FDé'],
      [4, 5, 'extra'],
    ]
  );
});

test('unknown commands and stray text are found', async () => {
  await assertFound('^XA^QQ1^XZ', /^error \^QQ There is no command \^QQ$/);
  await assertFound(inLabel('^F050,50^FDx^FS'), /^error \^F0 .*only \^FO with the letter O/);
  await assertFound(inLabel('^FO9,9~FDx^FS'), /^error ~FD There is no ~FD, only \^FD/);
  await assertFound(inLabel('^FO9,9^FDa^ b^FS'), /^error \^ .*write _5E and put \^FH before \^FD/);
  await assertFound('^XA^FDx^FS note ^XZ', /^warning null This text is ignored/);
});

test('missing ends and starts are found', async () => {
  await assertFound('^XA^FO9,9^FDx^FS', /^error \^XA .*it has no \^XZ/);
  await assertFound('^FO9,9^FDx^FS^FDy^FS^XZ', /^error \^FD Fields without \^XA/, /^warning \^XZ There is no \^XA/);
  await assertFound('^XA^FDx^FS^XA^FO9,50^FDx^FS^XZ', /^warning \^XA \^XZ is missing/);
  await assertFound(inLabel('^FO9,9^FDx^FO9,50^FDy^FS'), /^warning \^FD This field already has data/);
  await assertFound(inLabel('^FO9,9^GB9,9,1^FO9,50^FDy^FS'), /^warning \^GB \^FS is missing/);
  await assertFound(inLabel('^FO9,9^FDx^FDy^FS'), /^warning \^FD This field already has data/);
  await assertFound(inLabel('^FO9,9^BCN,50^FS'), /^warning \^BC It prints nothing/);
});

test('parameters are compared with what a printer accepts', async () => {
  await assertFound(inLabel('^FO9,9^GB9,9,2,X,9^FS'), /color must be B or W, not "X"/, /rounding must be .* 0 to 8/);
  await assertFound(inLabel('^FO9,9^A0X,30^FDx^FS'), /^warning \^A The orientation must be N, R, I or B, not "X"/);
  await assertFound(inLabel('^FO9,9^AJN,30^FDx^FS'), /no font J/);
  await assertFound(inLabel('^CWJ,E:A.TTF^FO9,9^AJN,30^FDx^FS'), /^info \^CW The font E:A.TTF is not stored/);
  await assertFound(inLabel('^CWJ,Z:A.FNT^FO9,9^AJN,30^FDx^FS'));
  await assertFound(inLabel('^FO9,9,0,5^FDx^FS'), /It has 3 parameters/);
  await assertFound(inLabel('^FO9,9^FDx^FS^ISR:F.GRF,X^FS'), /^warning \^IS .*must be Y or N, not "X"/);
  await assertFound(inLabel('^FO9,9^FDBL00-0^SFAAdd%d,1%1^FS^FO9,50^FD12A^SFnnA,F^FS^FO9,90^FD1^SFd^FS'));
  await assertFound(inLabel('^FO9,9^FDx1^SFxd,1^FS'), /mask must be made of the letters .*, not "xd"/);
  await assertFound(
    inLabel('^FO9,9^FD05^SFdd,-1^FS'),
    /^warning \^SF "-" in the increment adds nothing: .* from 0 to 9$/
  );
  await assertFound(inLabel('^FO9,9^FDAA^SFAA,b^FS'), /^warning \^SF "b" .* from A to Z$/);
  await assertFound(inLabel('^MUM^FOx,9^GB9,9,0.1^FS'), /x position must be a number, not "x"/);
});

test('the character set of an earlier label counts', async () => {
  const printer = new VirtualPrinter({ ...defaults, port: 0 }, { display: false });
  const label = inLabel('^FO9,9^FDé^FS');
  assert.match((await printer.check(label))[0].message, /Put \^CI28 before it/);
  await printer.receive('^XA^CI28^XZ');
  assert.deepEqual(await printer.check(label), []);
  await printer.receive('^XA^CI0^XZ');
  assert.equal((await printer.check(label)).length, 1);
});

test('data that does not suit its field is found', async () => {
  await assertFound(
    inLabel('^FO9,9^BEN,50^FD123^FS'),
    /does not fit/,
    /12 digits .* but there are 3\. .*zeros in front/
  );
  await assertFound(inLabel('^FO50,9^BUN,50^FD012345678901234^FS'), /only uses the first 11/);
  await assertFound(
    inLabel('^FO50,9^BEN,50^FD4006381333930^FS'),
    /check digit of this EAN-13 number should be 1, not 0/
  );
  await assertFound(inLabel('^FO9,9^B3N^FDabc^FS'), /Code 39 has no character "a"/);
  await assertFound(inLabel('^FO40,9^B2N,50^FD123^FS'), /^info \^FD .*adds a 0/);
  await assertFound(inLabel('^FO50,9^B9N,50^FD12345678901^FS'), /^warning \^FD .*first 10 digits/);
  await assertFound(inLabel('^FO9,9^BQN,2,3^FDhttp://a^FS'), /QR code must start with/);
  await assertFound(inLabel('^FO9,9^FH^FD_ZZ^FS'), /two hexadecimal digits must follow _/);
  await assertFound(inLabel('^FO9,9^FDé^FS^FO9,50^FDü^FS'), /Put \^CI28 before it/); // told once
  await assertFound(inLabel('^FO9,9^GFA,4,4,3,FF^FS'), /rows of 3/, /should have 4 bytes, but there are 1/);
});

test('a barcode of another product or number is found', async () => {
  const upcE = (digits) => inLabel(`^FO50,9^BY2^B9N,50^FD${digits}^FS`);
  for (const [manufacturer, from, to] of [
    ['04000', '00000', '00999'],
    ['04100', '00000', '00999'],
    ['04200', '00000', '00999'],
    ['04300', '00000', '00099'],
    ['04900', '00000', '00099'],
    ['04210', '00000', '00009'],
    ['04290', '00000', '00009'],
    ['04252', '00005', '00009'],
  ]) {
    const next = (product, step) => String(Number(product) + step).padStart(5, '0');
    await assertFound(upcE(manufacturer + from));
    await assertFound(upcE(manufacturer + to));
    const other = new RegExp(`another product: .* ${manufacturer}, .* ${from} to ${to}, not ${next(to, 1)}$`);
    await assertFound(upcE(manufacturer + next(to, 1)), other);
    if (from !== '00000') await assertFound(upcE(manufacturer + next(from, -1)), /another product/);
  }
  await assertFound(upcE('042520000'), /needs 10 digits, but there are 9/);
  await assertFound(upcE('425261')); // short already

  const caseCode = (data) => inLabel(`^FO50,9^BY2^BCN,50,Y,N,N,U^FD${data}^FS`);
  const digits = '0123456789012345678';
  await assertFound(caseCode(digits));
  await assertFound(caseCode(`>;${digits}`));
  await assertFound(caseCode(digits.slice(1)), /^warning \^FD .* 19 digits, but there are 18\. .* zeros behind them$/);
  await assertFound(caseCode(`${digits}9`), /there are 20\. The printer only uses the first 19$/);
  await assertFound(caseCode('ABC'), /can only contain digits$/);
  await assertFound(caseCode(digits).replace(',U', ',A'));
});

test('a symbol that does not exist is found', async () => {
  const symbol = (data) => inLabel(`^FO50,50^GSN,50,50${data}^FS`);
  for (const letter of 'ABCDE') await assertFound(symbol(`^FD${letter}`));
  await assertFound(symbol('^FH^FD_41'));
  for (const data of ['1', 'F', 'a']) await assertFound(symbol(`^FD${data}`), /^error \^FD .* letters A to E/);
  await assertFound(symbol(''), /^warning \^GS It prints nothing, because the field has no \^FD$/);
  await assertFound(`^XA^DFR:S.ZPL^FS^FO9,9^GSN,50,50^FN1^FS^XZ`);
});

test('a label that cannot be printed does not stop the check', async () => {
  const missing = '^XA^FO20,20^BCN,50^FD123^GSN,40,40^FS^XZ';
  const expected = [
    /^error \^FD .* letters A to E/,
    /^warning \^GS This field already has \^BC\. Is \^FS missing before it\?$/,
  ];
  await assertFound(missing, ...expected);
  await assertFound(`${missing}\n^XA^FO9,9^QQ^FDx^FS^XZ`, ...expected, /^error \^QQ/);
  await assertFound(missing.replace('123', 'A'), expected[1]);
});

test('no failure of the renderer stops the check', async (t) => {
  const renderer = require('../render');
  const modules = ['../check/layout', '../check'].map((name) => require.resolve(name));
  const loaded = modules.map((path) => require.cache[path]);
  const { render } = renderer;
  t.after(() => {
    renderer.render = render;
    modules.forEach((path, i) => (require.cache[path] = loaded[i]));
  });
  const zpl = '^XA^FO20,20^BY2^BCN,50^FD123^FS^FO20,120^FB300,2^FDa b^FS^XZ';
  for (let working = 0; working < 4; working++) {
    let calls = 0;
    renderer.render = (...args) => (calls++ < working ? render(...args) : Promise.reject(new Error('unreachable')));
    for (const path of modules) delete require.cache[path];
    const { check } = require('../check');
    const { commands, storage, configs } = createPrinter();
    const problems = await check(zpl, { configs, storage, media: commands.media, prefixes: commands.prefixes });
    assert.ok(problems.every(({ message }) => /the renderer crashed/.test(message)));
    if (!working) assert.equal(problems.length, 2);
  }
});

test('thousands of problems take no longer than their number', async () => {
  const many = '^F010,10\n'.repeat(40000);
  const names = Array.from({ length: 10000 }, (_, i) => `^FO9,9^XGR:A${i}.GRF^FS`).join('');
  const start = performance.now();
  const problems = await createPrinter().check(many);
  assert.deepEqual(problems.at(-1).omitted, { error: 39900, warning: 0, info: 0 });
  assert.deepEqual(
    problems.slice(0, 100).map(({ line, column, start: from }) => [line, column, from]),
    Array.from({ length: 100 }, (_, i) => [i + 1, 1, i * 9])
  );
  const last = async (zpl) => (await createPrinter().check(zpl)).at(-1).message;
  assert.equal(await last('^'.repeat(200000)), 'Only 100 problems are listed. Left out: 199900 errors');
  assert.equal(await last(inLabel(names)), 'Only 100 problems are listed. Left out: 9900 errors');
  assert.ok(performance.now() - start < 5000);
});

test('an error is listed however many warnings come before it', async () => {
  const warnings = (count) => '^XA stray^XZ\n'.repeat(count);
  const count = (problems, severity) => problems.filter((problem) => problem.severity === severity).length;
  const all = await createPrinter().check(`${warnings(99)}^XA^F050,50^XZ`);
  assert.deepEqual([all.length, count(all, 'warning'), all.at(-1).line], [100, 99, 100]);

  const cut = await createPrinter().check(`${warnings(150)}^XA^F050,50^XZ\n${warnings(1)}`);
  assert.deepEqual([cut.length, count(cut, 'warning'), count(cut, 'error')], [101, 99, 1]);
  const [error, note] = cut.slice(-2);
  assert.deepEqual([error.severity, error.line], ['error', 151]);
  assert.deepEqual(
    [note.severity, note.message, note.line],
    ['info', 'Only 100 problems are listed. Left out: 52 warnings', 151]
  );
});

test('a PDF417 that is too small for its data is found', async () => {
  const text = 'A long text that does not fit. '.repeat(8);
  const barcode = (parameters, data = text) => `^FO9,9^B7N,2${parameters}^FD${data}^FS`;
  await assertFound(
    inLabel(`^FO9,300^FDText^FS${barcode(',2,3,3')}`),
    /^error \^B7 It is not printed: the data does not fit in 3 rows and 3 columns\. Allow more/
  );
  await assertFound(inLabel(barcode(',2,,3')), /does not fit in 3 rows\./);
  await assertFound(inLabel(barcode(',2,1')), /does not fit in 1 column\./);
  await assertFound(inLabel(barcode('', text.repeat(20))), /too much data for a PDF417/);
  // Only the one that is missing, also from a stored format
  await assertFound(
    `^XA^DFR:T.ZPL^FS^FO9,9^B7N,2,2,3,3^FN1^FS^XZ^XA^XFR:T.ZPL^FS^FN1^FD${text}^FS^XZ`,
    /^error \^XF It is not printed: .* 3 rows/
  );
  await assertFound(inLabel(`${barcode(',2,6,40')}^FO9,200${barcode(',2,3,3').slice(6)}`), /3 rows and 3 columns/);
  await assertFound(inLabel(barcode(',2,3', 'Short')));
  await assertFound('^XA^DFR:T.ZPL^FS^FO9,9^B7N,2,2,3,3^FN1^FS^XZ^XA^XFR:T.ZPL^FS^XZ');
  await assertFound(inLabel(barcode(',2,3,3')), /printed/); // it is alone on the label
});

test('fields that do not fit on the label are found', async () => {
  await assertFound(inLabel('^FO9,9^GB803,9,9^FS^FO0,397^GB812,9,9^FS')); // exactly up to the edges
  await assertFound(
    inLabel('^FO9,9^GB804,9,9^FS^FO0,397^GB9,11,11^FS^FO9,50^FDx^FS'),
    /^warning \^GB .*Cut off: 1 dot at the right$/,
    /^warning \^GB .*Cut off: 2 dots at the bottom$/
  );
  await assertFound(inLabel('^LH800,0^FO12,9^FDx^FS'), /starts at x 812, but the label is 812 dots wide/);
  await assertFound(inLabel('^FT9,10^A0N,60^FDTop^FS'), /dots at the top/);
  await assertFound(inLabel('^PW400^FO390,9^GB20,9,9^FS'), /10 dots at the right/);
  assert.deepEqual(await find(inLabel('^FO0,500^GB9,9,9^FS'), createPrinter({ height: '3' })), []);
});

test('with ^JMB, a label has half as many dots', async () => {
  await assertFound(inLabel('^JMB^FO50,50^A0N,30^FDHello^FS'));
  await assertFound(inLabel('^JMB^FO300,50^GB200,9,9^FS'), /^warning \^GB .* Cut off: 94 dots at the right$/);
  await assertFound(inLabel('^JMB^FO500,50^A0N,30^FDHello^FS'), /It starts at x 500, but the label is 406 dots wide/);
  await assertFound(inLabel('^JMB^FO50,50^BY1^BCN,50,N^FDab^FS')); // its bars are 2 dots of the printer wide
  await assertFound(inLabel('^FO500,50^A0N,30^FDHello^FS^JMB')); // too late for this label
});

test('a character that belongs to no image is found', async () => {
  await assertFound(
    inLabel('^FO9,9^GFA,4,4,1,FF.FFFFFF^FS'),
    /^warning \^GF "\." is no part of an image, so it is ignored/
  );
  await assertFound(inLabel('^FO9,9^GFA,4,4,1,FF,!:^FS'));
});

test('a field that ends at the right edge of the label fits', async () => {
  const text = '^A0N,30^FDHello^FS';
  for (const zpl of [`^FO812,50,1${text}`, `^FWN,1^FO812,50${text}`, `^FWN,1^FO812,50${text}^FWN,0^FO9,9${text}`])
    await assertFound(inLabel(zpl));
  await assertFound(inLabel(`^FWN,1^FO812,50,0${text}`), /It starts at x 812, but the label is 812 dots wide/);
});

test('texts that need more lines than their block has are found', async () => {
  const block = (parameters, text, origin = '^FO20,20^A0N,30,30') => inLabel(`${origin}^FB${parameters}^FD${text}^FS`);
  const words = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh';
  await assertFound(block('200,2,0,C', words), /^warning \^FD The text does not fit in the 2 lines of \^FB/);
  await assertFound(block('200', words), /the one line of/);
  await assertFound(block('400,2', 'one\\&two\\&three'), /the 2 lines of/);
  await assertFound(block('200,2,0,J', words, '^FO200,20^A0B,30,30'), /the 2 lines of/);
  await assertFound(block('406,1,0,C', 'A-14-03', '^FO20,20^A0N,95'), /the one line of/); // it is 406.3 dots wide
  await assertFound(block('407,1,0,C', 'A-14-03', '^FO20,20^A0N,95'));
  // Only the one that is too long
  const [found, ...others] = await find(
    inLabel(`^FO9,9^FB700^FDx^FS\n^FO9,99^FB90^FD${words}^FS\n^FO9,199^FB700^FDy^FS`)
  );
  assert.match(found, /the one line of/);
  assert.deepEqual(others, []);

  // Turned ones, for which one more line moves the others by its height
  for (const [place, turn] of [
    ['560,0', 'R'],
    ['560,0', 'B'],
    ['0,100', 'I'],
  ]) {
    const origin = `^FO${place}^A0${turn},240,240`;
    await assertFound(block('380,1,0,C', 'BA', origin));
    await assertFound(block('200,1,0,C', 'B A', origin), /the one line of/);
  }
  await assertFound(inLabel('^FWR^FO560,0^A0,240,240^FB380,1,0,C^FDBA^FS'));
  await assertFound(inLabel('^FWR^CF0,240^FO560,0^FB380,1,0,C^FDBA^FS'));
  await assertFound(inLabel('^CF0,360^FO420,0^A0R^FB390,1^FDB^FS'));
  await assertFound(block('200,1', words, '^FO20,20^A@N,30,30,E:ZEBRA.TTF'), /the one line of/, /font/);
  // One more line moves a text at ^FT up
  await assertFound(block('609,1', 'HALF', '^FT0,192^A0N,236,224'));
  const large = createPrinter({ height: '6', density: '24' });
  await assertFoundOn(large, block('3000,1,0,C', 'BA', '^FO1900,100^A0R,450,450'));

  await assertFound(block('200,9,0,C', words));
  await assertFound(block('400,2', 'one\\&two\\&'));
  await assertFound(block('750,3,0,R', words, '^FT20,300^A0N,30,30'));
  await assertFound(block('350,3,0,J', words, '^FT200,390^A0B,30,30'));
  await assertFound(block('90', '{{recipient.name}}')); // the text is not known
  await assertFound(inLabel('^FO9,9^FB700^BY2^BCN,80^FD12345678901^FS'));
});

test('checking changes nothing in the printer', async () => {
  const printer = createPrinter();
  const recall = inLabel('^FO9,9^XGR:A.GRF^FS');
  assert.deepEqual(await find(`~DGR:A.GRF,1,1,FF^XA^PW99^MNN^LL99^XZ`, printer), []);
  assert.match((await find(recall, printer))[0], /^error \^XG The graphic R:A.GRF is not stored/);
  assert.equal(printer.commands.media.dots.width, 812);
  assert.deepEqual(await find(inLabel('^FO9,9^FDx^FS^ISR:A.GRF,N'), printer), []);
  assert.match((await find(recall, printer))[0], /not stored/);
  await printer.receive('~DGR:A.GRF,1,1,FF');
  assert.deepEqual(await find(recall, printer), []);
});

test('images without a size, text blocks without a width and odd numbers are found', async () => {
  await assertFound(inLabel('^FO9,9^GFA,,,,FF^FS'), /^error \^GF It needs the number of bytes/);
  await assertFound(inLabel('^FO9,9^GFA,3,3,2,FFFFFF^FS'), /^warning \^GF 3 bytes cannot be split into rows of 2/);
  await assertFound(inLabel('^FO9,9^A0N,30^FB^FDx^FS'), /^warning \^FB Without a width/);
  await assertFound(inLabel('^FO40,9^B2N,50^FD123^FS'), /^info \^FD The number of digits is odd/);
});

test('fields without a complete position are checked where they are printed', async () => {
  const name = '^FO50,100^A0N,40^FDName:^FS';
  await assertFound(inLabel(`${name}^FT^BCN,50^FD123^FS^FT200^GB9,9,9^FS`));
  await assertFound(inLabel(`${name}^FT^A0N,40^FD${'x'.repeat(60)}^FS`), /^warning \^FD .*at the right$/);
  await assertFound(inLabel('^LH20,20^FM50,50,50,200^B7N,5,2,4^FDabc^FS'));
  await assertFound(inLabel('^FM900,50,50,200^B7N,5,2,4^FDabc^FS'), /^warning \^B7 It starts at x 900/);
});

test('a label that does not fit on a full drive is an error', async () => {
  // The image of the label needs more than the 1000 bytes that are left
  const found = await find(`~DGR:L.GRF,6290456,6290456,FF,${inLabel('^FO9,9^GB9,9,9^FS^ISR:FORM.GRF,N^FS')}`);
  assert.ok(
    found.some((text) => /^error \^IS R:FORM\.GRF is not stored: drive R: is full/.test(text)),
    found.join('\n')
  );
});

test('the size of a field is found with other units and another label home', async () => {
  await assertFound(inLabel('^MUM^LH5,5^FO5,5^GB10,5,0.5^FS'));
  await assertFound(inLabel('^MUM^LH95,5^FO5,5^GB10,5,0.5^FS'), /^warning \^GB It does not fit/);
});

test('^LS and ^LT move all fields, also from an earlier label', async () => {
  const box = (x, y) => `^FO${x},${y}^GB50,40,3^FS`;
  const cases = [
    // The same as without them: at the right edge, over it and outside, and the same at the bottom
    ['^LS200', [962, 9], [762, 9]],
    ['^LS200', [972, 9], [772, 9]],
    ['^LS200', [1012, 9], [812, 9]],
    ['^LS-200', [562, 9], [762, 9]],
    ['^LS-200', [572, 9], [772, 9]],
    ['^LS-200', [612, 9], [812, 9]],
    ['^LT100', [9, 266], [9, 366]],
    ['^LT100', [9, 280], [9, 380]],
    ['^LT100', [9, 306], [9, 406]],
    ['^LT-100', [9, 466], [9, 366]],
    ['^LT-100', [9, 480], [9, 380]],
    ['^LT-100', [9, 506], [9, 406]],
    ['^MUM^LS25^LT-12.5^MUD', [972, 480], [772, 380]],
  ];
  for (const [shift, moved, plain] of cases) {
    const expected = await find(inLabel(box(...plain)));
    assert.deepEqual(await find(inLabel(shift + box(...moved))), expected, shift);
    assert.deepEqual(await find(inLabel(box(...moved) + shift)), expected, `${shift} at the end`);
    if (!/LT/.test(shift)) assert.deepEqual(await find(`^XA${shift}^XZ${inLabel(box(...moved))}`), expected, shift);
  }
  await assertFound(inLabel(`^LS50${box(20, 20)}`), /Cut off: 30 dots at the left$/);
  await assertFound(inLabel(`^LT200${box(9, 306)}`)); // too much for a printer
});

test('a letter that an earlier label has given a font is known', async () => {
  const text = inLabel('^FO9,9^AIN,30^FDx^FS');
  await assertFound(text, /font "?I/i);
  await assertFound(inLabel('^CWI,E:NONE.TTF') + text, /E:NONE\.TTF is not stored/);
  const printer = createPrinter();
  await printer.receive('~DYE:TEST,A,T,4,,00010000^XA^CWI,E:TEST.TTF^XZ');
  assert.ok(!(await find(text, printer)).some((message) => /have no font/.test(message)));
});

test('the conversion of ^MU counts', async () => {
  for (const same of ['150', '200', '300', '600'])
    await assertFound(inLabel(`^MUd,${same},${same}^FO20,20^GB50,50,3^FS`));
  await assertFound(inLabel('^MUd,150,250^FO20,20^GB50,50,3^FS'), /dpi must be 150, 200, 300 or 600, not "250"/);
  await assertFound(inLabel('^MUd,150,300^FO406,20^GB50,50,3^FS'), /starts at x 812/);
  await assertFound(inLabel('^MUd,150,300^LH100,0^FO281,20^GB25,25,3^FS'));
  await assertFound(inLabel('^MUd,150,300^LH100,0^FO282,20^GB25,25,3^FS'), /Cut off: 2 dots at the right/);
});

test('a problem in a stored format is told where it is recalled', async () => {
  const printer = createPrinter();
  await printer.receive('^XA^DFR:WIDE.ZPL^FS^FO780,9^GB99,9,9^FS^XZ');
  await assertFoundOn(printer, '^XA^XFR:WIDE.ZPL^FS^XZ', /^warning \^XF A field of this label: It does not fit/);
});

test('a length that counts from the next label is found', async () => {
  await assertFound('^XA^MNN^FO9,9^GB9,9,9^FS^LL200^XZ', /^warning \^LL It counts from the next label/);
});

test('it tells which characters the font of the emulator does not have', async () => {
  const text = (zpl) => inLabel(`^CI28^FO20,20${zpl}^FS`);
  await assertFound(
    text('^A0N,40^FDЖивой 1^FS'),
    /^warning \^FD Font 0 .* does not have Ж и в о й\. They are not printed here/
  );
  await assertFound(text('^A0N,40^FH^FD_D0_96^FS'), /does not have Ж\./);
  await assertFound(`${inLabel('^CF0,40')}${text('^FDЖ')}`, /does not have Ж\./);
  for (const zpl of [
    '^A0N,40^FDŻółć é ├^FS',
    '^ADN,36,20^FDЖ^FS',
    '^BQN,2,4^FDQA,Ж^FS',
    '^A@N,40,40,E:OWN.TTF^FDЖ^FS',
  ]) {
    assert.doesNotMatch((await find(text(zpl))).join(), /does not have/, zpl);
  }
});

test('graphics in binary form are checked as they are printed, and offsets are those of the text', async () => {
  const bytes = Buffer.from('^XA~~^FD\xff\xfe\n^'.padEnd(200, 'U'), 'latin1');
  const label = '^XA^FO50,50^XGR:LOGO.GRF,1,1^FS';
  const sent = (rest) =>
    Buffer.concat([
      Buffer.from('~DYR:LOGO,B,G,200,10,'),
      bytes,
      Buffer.from(`${label}^CI28^FO9,99^A0N,30^FDé^FS${rest}^XZ`),
    ]);
  await assertFound(sent(''));
  const zpl = sent('^FO9,150^A0N,30^FDü^FS^QQ');
  const [{ message, line, start, end }, ...others] = await createPrinter().check(zpl);
  assert.deepEqual(
    [message, line, zpl.toString().slice(start, end), others],
    ['There is no command ^QQ', 2, '^QQ', []]
  );
});

test('a placeholder is no mistake in the data of a barcode', async () => {
  const commands = ['^BUN,100', '^BEN,100', '^B8N,100', '^B9N,100', '^B2N,100', '^B3N,N,100', '^BKN,N,100', '^BIN,100'];
  for (const command of [...commands, '^BMN,A,100', '^BCN,100', '^BZN,40', '^BXN,8,200']) {
    for (const data of ['{{x}}', '<number>']) await assertFound(inLabel(`^FO50,50${command}^FD${data}^FS`));
  }
  // The other fields are still checked
  await assertFound(
    inLabel('^FO50,50^BEN,100^FD{{x}}^FS^FO50,200^BEN,100^FDabc^FS^FO790,20^A0N,40^FDText^FS'),
    /^error \^BE It cannot be printed/,
    /^warning \^FD It does not fit/
  );
});

test('a format that can be stored elsewhere is only a warning', async () => {
  const label = '^XA^XFE:ITEM.ZPL^FS^FN1^FDx^FS^XZ';
  for (const [options, severity] of [
    [{}, 'error'],
    [{ isAlone: true }, 'warning'],
  ]) {
    const problems = await createPrinter().check(label, options);
    assert.deepEqual(
      problems.map((problem) => [problem.severity, problem.message]),
      [[severity, 'The format E:ITEM.ZPL is not stored']]
    );
  }
});

test('data that Code 128 leaves out is found', async () => {
  const code = (data, mode = 'N') => inLabel(`^FO50,50^BY2^BCN,80,N,N,N,${mode}^FD${data}^FS`);
  for (const [data, pattern, mode] of [
    ['x->y', /^warning \^FD \^BC has no code >y, .* write >0$/],
    ['a>', /^warning \^FD \^BC has no code >,/],
    ['>;12345', /^warning \^FD In subset C .* so "5" is not printed as it is written/],
    ['>;12AB34', /so "AB34" is not/],
    ['>;123>6AB', /so "3" is not/],
    ['a>57', /so "7" is not/],
    ['>;12>7AB', /^warning \^FD In subset A/],
    ['>;12345', /so "5" is not/, 'A'], // has codes, because it starts with one
    ['(01)123(10)A', /^warning \^FD GS1 needs 14 digits after \(01\), but there are 3/, 'D'],
    ['(10)A>8(17)2501', /GS1 needs 6 digits after \(17\), but there are 4/, 'D'],
  ]) {
    await assertFound(code(data, mode), pattern);
  }
  for (const [data, mode] of [
    ['a>0b><c>=d'],
    ['>;1234'],
    ['>;>81234 56>6A'],
    ['>:AB>512>6C>534'],
    ['x->y', 'A'],
    ['(01)12345678901231(10)A', 'D'],
    ['(00)340123450000010010', 'D'],
    ['(00)34012345000001001', 'D'], // without its check digit
    ['(3102)001250>8(8005)123456', 'D'],
  ]) {
    await assertFound(code(data, mode));
  }
});

test('a text that is cut off by ^TB is found', async () => {
  const text = (height, data = 'Keep refrigerated at all times', turned = 'N') =>
    inLabel(`^FO300,100^A0${turned},40^TB${turned},250,${height}^FD${data}^FS`);
  const CUT = /^warning \^FD The text does not fit in the height of \^TB/;
  await assertFound(text(80), CUT);
  await assertFound(text(40), CUT);
  for (const turned of ['R', 'I', 'B']) await assertFound(text(50, undefined, turned), CUT);
  await assertFound(text(160));
  await assertFound(text(40, 'Hello'));
  await assertFound(text(40, '{{text that is longer than this}}'));
});
