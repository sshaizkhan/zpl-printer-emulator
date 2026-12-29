// A barcode with data that it cannot have is left out, and the rest of the label is printed
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { VirtualPrinter, defaults, render, replay } = require('..');
const { Recorder } = require('../recording');

const settings = { ...defaults, width: '4', height: '3' };
const inLabel = (content) => `^XA${content}^FO20,400^A0N,30^FDText^FS^XZ`;
const BAD = '^FO20,20^BEN,60^FDABC^FS';
const REASON = 'The barcode ^BE is not printed: EAN-13: need at least 12 digits, got 0';

/** Renders a label like a printer: { image, omitted } */
async function draw(zpl) {
  const omitted = [];
  const image = await render(zpl, settings, { onOmitted: (barcode) => omitted.push(barcode) });
  return { image, omitted };
}

function createPrinter(options) {
  const printer = new VirtualPrinter(settings, options);
  printer.labels = [];
  printer.errors = [];
  printer.on('label', (label) => printer.labels.push(label));
  printer.on('render-error', ({ message }) => printer.errors.push(message));
  return printer;
}

test('every kind of barcode with data that it cannot have leaves the other fields', async () => {
  const { image: text } = await draw(inLabel(''));
  const kinds = `B0N,5 B1N,N,60 B2N,60 B3N,N,60 B4N,20 B5N,60 B7N,5,5 B8N,60 B9N,60 BAN,60 BBN,8 BCN,60 BD5 BEN,60 BFN,8
    BIN,60 BJN,60 BKN,N,60 BLN,60 BMN,A,60 BPN,N,60 BQN,2,5 BRN,1,3 BRN,6,3 BSN,60 BTN,2,3,30 BUN,60 BXN,5,200 BZN,60
    BZN,60,Y,N,3`;
  for (const kind of kinds.split(/\s+/)) {
    for (const data of ['', 'A', 'é', '12é']) {
      const field = `^FO20,20^${kind}^FD${data}^FS`;
      const { image, omitted } = await draw(inLabel(`^CI28${field}`));
      if (!omitted.length) continue; // it can have this data, or prints nothing without a reason
      assert.deepEqual(image, text, field);
      assert.match(omitted[0].message, new RegExp(`^The barcode \\^${kind.slice(0, 2)} is not printed: .`));
      await assert.rejects(render(inLabel(`^CI28${field}`), settings), field); // for the check and the designer
    }
  }
});

test('each barcode that cannot be drawn is left out, wherever it is', async () => {
  const good = '^FO20,100^BY3^BCN,60,N^FD12^FS';
  const { image, omitted } = await draw(inLabel(`${BAD}${good}^FO20,200^BZN,50^FD1-2^FS^CF0,60^FO300,20^FDa^FS${BAD}`));
  assert.deepEqual(image, (await draw(inLabel(`${good}^CF0,60^FO300,20^FDa^FS`))).image);
  assert.deepEqual(
    omitted.map(({ number, message }) => [number, message.slice(0, 15)]),
    [
      [0, 'The barcode ^BE'],
      [2, 'The barcode ^BZ'],
      [3, 'The barcode ^BE'],
    ]
  );
  // What such a field sets for the others or for the whole label still counts
  const turned = await draw(inLabel(BAD.replace('^BE', '^CF0,50^POI^BY4^BE') + '^FO9,99^BCN,50^FD1^FS^FDx^FS'));
  assert.deepEqual(turned.image, (await draw(inLabel('^CF0,50^POI^BY4^FO9,99^BCN,50^FD1^FS^FDx^FS'))).image);
});

test('a label with nothing else is an error', async () => {
  await assert.rejects(draw(`^XA${BAD}^XZ`), /EAN-13: need at least 12 digits/);
  await assert.rejects(draw(`^XA${BAD}^FO20,200^BZN,50^FDA^FS^XZ`), /EAN-13/);
  const printer = createPrinter();
  await printer.receive(`^XA${BAD}^XZ`);
  assert.deepEqual([printer.labels.length, printer.errors.length], [0, 1]);
});

test('a printer prints the label, tells what is missing, and does not list it', async () => {
  const printer = createPrinter();
  await printer.receive(inLabel(`${BAD}^FO20,100^BCN,60^FD12^FS^PQ3`));
  assert.deepEqual(printer.errors, [REASON]); // once for equal copies
  assert.equal(printer.labels.length, 3);
  for (const { fields } of printer.labels)
    assert.deepEqual(
      fields.map(({ data }) => data),
      ['12', 'Text']
    );

  // An image that is stored too
  await printer.receive('^XA^FO9,9^BZN,50^FDA^FS^FO9,99^A0N,30^FDx^FS^ISR:A.GRF,N^XZ');
  assert.match(printer.errors[1], /^The barcode \^BZ is not printed/);
});

test('a recording of such a label can be replayed', async () => {
  const printer = createPrinter();
  const recorder = new Recorder(printer, { redacted: false });
  await printer.receive(inLabel(`${BAD}^PQ2`));
  recorder.stop();
  const { match, mismatch } = await replay(recorder.recording);
  assert.ok(match, JSON.stringify(mismatch));
});

test('a label with more than 50 such barcodes is not printed', async () => {
  assert.equal((await draw(inLabel(BAD.repeat(50)))).omitted.length, 50);
  await assert.rejects(draw(inLabel(BAD.repeat(51))), /EAN-13/);
});

test('a ^FT without a position goes on where such a barcode starts', async () => {
  const printer = createPrinter();
  await printer.receive(inLabel(`${BAD}^FT^A0N,30^FDx^FS`));
  const [{ fields }] = printer.labels;
  assert.deepEqual(fields, [
    { type: 'text', data: 'x', x: 20, y: 20 },
    { type: 'text', data: 'Text', x: 20, y: 400 },
  ]);
});
