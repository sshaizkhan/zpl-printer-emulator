// The escape character of ^BX
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { VirtualPrinter, defaults, readLabel, render } = require('..');

const inLabel = (field) => `^XA^FO50,50${field}^FS^XZ`;
async function read(zpl) {
  const { barcodes } = await readLabel(await render(zpl, defaults), []);
  return barcodes.map(({ data }) => data);
}

const GS1 = '(01)04006381333931(10)LOT1';
const DATA = '1010400638133393110LOT1';

test('without an escape character, the data is what is sent', async () => {
  for (const [field, expected] of Object.entries({
    '^BXN,6,200^FDA_B': 'A_B',
    '^BXN,6,200^FDuser_name': 'user_name',
    '^BXR,6,200^FDPART_123': 'PART_123',
    '^BXN,6,200,,,,^FDA__B': 'A__B',
    '^BXN,6,200^FH^FDA_5F1_41': 'A_1A',
    '^BXN,6,200^FH#^FDA_1#5F2': 'A_1_2',
    '^BXN,6,200^FVA_1': 'A_1',
    '^BXN,6,200^SNA_1,1,Y': 'A_1',
  })) {
    assert.deepEqual(await read(inLabel(field)), [expected], field);
  }
});

test('the escape character can be any, also ~', async () => {
  for (const [field, expected] of Object.entries({
    [`^BXN,6,200,0,0,1,_^FD_${DATA}`]: GS1,
    [`^BXN,6,200,0,0,1,#^FD#${DATA}`]: GS1,
    [`^BXN,6,200,0,0,1,~^FH\\^FD\\7E${DATA}`]: GS1,
    [`^BXN,6,200,0,0,1,~,1^FH^FD_7E${DATA}`]: GS1,
    '^BXN,6,200,0,0,1,~^FH^FDa_5Fb_7E_7Ec': 'a_b~c',
  })) {
    assert.deepEqual(await read(inLabel(field)), [expected], field);
  }
});

test('~ as the escape character is no command, also with other prefixes, and elsewhere it is one', async () => {
  const printer = new VirtualPrinter({ ...defaults });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  const field = `^BXN,6,200,0,0,1,~^FH\\^FD\\7E${DATA}`;
  assert.deepEqual(await printer.check(inLabel(field)), []);
  assert.deepEqual(await printer.check(inLabel('^BXN,6,200^FDuser_name')), []);
  const [problem] = await printer.check(inLabel('^BXN,6,200,0,~,1^FDab'));
  assert.match(problem.message, /There is no command after ~/);

  await printer.receive(`^XA^CC+^CT!^XZ${inLabel(field).replaceAll('^', '+')}`);
  assert.deepEqual((await readLabel(labels[0].image, [])).barcodes[0].data, GS1);
});

test('the check tells that _1 without an escape character is no FNC1', async () => {
  const printer = new VirtualPrinter({ ...defaults });
  const messages = async (field) => (await printer.check(inLabel(field))).map(({ message }) => message);
  assert.match((await messages(`^BXN,6,200^FD_${DATA}`))[0], /^This prints the characters _1\. .*\^BXN,8,200,,,,_$/);
  assert.deepEqual(await messages(`^BXN,6,200,,,,_^FD_${DATA}`), []);
  assert.deepEqual(await messages('^BXN,6,200^FDPART_123'), []);
});
