// What a label sets for the labels after it: ^LH, ^LS, ^PO, ^PM, ^LR, ^FW, ^CF and ^BY
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { ManualClock, Recorder, VirtualPrinter, defaults, replay } = require('..');
const { findRecordingProblem } = require('../recording-problem');

const FIELDS = '^FO20,30^A0,20^FDab^FS^FO20,60^FDc^FS^FO20,90^BCN,,N^FD12^FS^FO5,5^GB20,30,30^FS^FO5,5^GB30,20,20^FS';

function createPrinter(configs, options) {
  const printer = new VirtualPrinter({ ...defaults, density: '8', width: '2', height: '1', ...configs }, options);
  Object.assign(printer, { images: [], zpl: [], told: [] });
  printer.on('label', ({ image, zpl }) => {
    printer.images.push(image);
    printer.zpl.push(zpl);
  });
  printer.on('command', ({ command, message }) => printer.told.push(`${command}: ${message}`));
  return printer;
}

/** What is drawn for the last label, with the dots as text. */
const drawn = (image) => Buffer.from(PNG.sync.read(image).data).toString('base64');

async function draw(...labels) {
  const printer = createPrinter();
  for (const label of labels) await printer.receive(`^XA${label}^XZ`);
  return drawn(printer.images.at(-1));
}

test('a setting counts for the labels after it, as if it were in them', async () => {
  const plain = await draw(FIELDS);
  for (const [sent, expected = sent] of [
    ['^LH50,40'],
    ['^LH50,40^LH10', '^LH10,40'],
    ['^LS-30'],
    ['^POI'],
    ['^PMY'],
    ['^LRY'],
    ['^FWR'],
    ['^CF0,30'],
    ['^CFB^CF,22', '^CFB,22'],
    ['^BY3'],
    ['^BY4,2.5^BY,,50', '^BY4,2.5,50'],
    ['^MUM^LH5,4^BY,,5^MUD', '^LH40,32^BY,,40'],
  ]) {
    const same = await draw(expected + FIELDS);
    assert.notEqual(same, plain, sent);
    assert.equal(await draw(sent + FIELDS, FIELDS), same, sent);
    assert.equal(await draw(sent, FIELDS), same, `${sent}, in a format without fields`);
  }
});

test('a later setting replaces it, and one without a value or a wrong one does not', async () => {
  const plain = await draw(FIELDS);
  assert.equal(
    await draw('^LH9,9^POI^PMY^LRY^LS5^FWR^BY5^CF0,50', '^LH0,0^PON^PMN^LRN^LS0^FWN^BY2,3,10^CFA,9,5', FIELDS),
    plain
  );
  assert.equal(await draw('^LH^POX^PM^LR^LSa^FWQ^BYx^CF', FIELDS), plain);
  assert.equal(await draw('^LH9,9', `^LH30,30${FIELDS}`), await draw(`^LH30,30${FIELDS}`));
  assert.equal(await draw('^DFR:A^FS^LH50,50^FO1,1^FN1^FS', FIELDS), plain); // a stored format sets nothing yet
  assert.equal(
    await draw('^DFR:A^FS^LH50,50^FO1,1^FN1^FS', '^XFR:A^FS^FN1^FDx^FS', FIELDS),
    await draw(`^LH50,50${FIELDS}`)
  );
});

test('the label keeps its ZPL, and only a format without fields tells what it has set', async () => {
  const printer = createPrinter();
  await printer.receive(`^XA^LH50,40${FIELDS}^XZ^XA${FIELDS}^XZ`);
  assert.deepEqual(printer.told, []);
  assert.equal(printer.zpl[1], `^XA${FIELDS}^XZ`);
  await printer.receive('^XA^LH50,40^POI^FWR^XZ');
  assert.deepEqual(printer.told, ['^POI: The print orientation is now I', '^FWR: The field orientation is now R']);
});

test('a refused label sets nothing, and a waiting one keeps what counted when it was accepted', async () => {
  const printer = createPrinter({ zplPrinterPaused: true, maxWaitingLabels: 1 });
  printer.receive(`^XA^LH50,40${FIELDS}^XZ`);
  await printer.receive(`^XA^POI${FIELDS}^XZ`);
  assert.deepEqual(printer.commands.media.defaults, { LH: '50,40' });
  await printer.receive('^XA^PMY^XZ');

  const other = createPrinter({}, { waiting: JSON.parse(JSON.stringify(printer.waitingLabels)) });
  other.update();
  while (!other.images.length) await new Promise(setImmediate);
  assert.equal(drawn(other.images[0]), await draw(`^LH50,40${FIELDS}`));
});

test('a recording that starts later has them, and damaged ones are refused', async () => {
  const clock = new ManualClock(0);
  const printer = createPrinter({}, { clock });
  await printer.receive('^XA^LH50,40^XZ');
  const recorder = new Recorder(printer, { redacted: false });
  await printer.receive(`^XA${FIELDS}^XZ`);
  recorder.stop();
  const recording = JSON.parse(JSON.stringify(recorder.recording));
  assert.equal((await replay(recording)).match, true);
  for (const damaged of [{ LH: 5 }, { LH: '5^XZ' }, { XX: '1' }, 'x', null]) {
    recording.memory.media.defaults = damaged;
    assert.match(findRecordingProblem(recording), /damaged/, JSON.stringify(damaged));
  }
});

test('an image for later labels is drawn with them, and the check knows them too', async () => {
  const image = '^FO5,5^GB9,9,9^FS^ISR:A.GRF,N^FS';
  const recall = '^LH0,0^ILR:A.GRF^FS';
  assert.equal(await draw('^LH50,40', image, recall), await draw(`^LH50,40${image}`, recall));
  const printer = createPrinter();
  await printer.receive('^XA^LH395,0^XZ');
  const [problem] = await printer.check('^XA^FO0,0^GB90,9,9^FS^XZ');
  assert.match(problem.message, /does not fit on the label/);
});
