// What a label sets for the labels after it: ^LH, ^LS, ^PO, ^PM, ^LR, ^FW, ^CF, ^BY and ^CW, and going back to the start with ~JR and ^JU
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { ManualClock, Recorder, VirtualPrinter, defaults, replay } = require('..');
const { isDefaults } = require('../label-defaults');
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
    ['^LT30'],
    ['^LT-9'],
    ['^LT30^LT500', '^LT30'], // too far, so it does not count
    ['^MUM^LT4', '^LT32'],
    ['^POI'],
    ['^PMY'],
    ['^LRY'],
    ['^FWR'],
    ['^CF0,30'],
    ['^CFB,36,27^CF0', '^CF0,36,27'],
    ['^CF0,60^CF0,,30', '^CF0,,30'],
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

test('numbers can be written without a digit before the point, or with a plus', async () => {
  for (const [sent, expected] of [
    ['^MUI^LH.25,.5^MUD', '^LH51,102'],
    ['^LS+20', '^LS20'],
    ['^LH5.,10', '^LH5,10'],
  ]) {
    assert.equal(await draw(sent + FIELDS, FIELDS), await draw(expected + FIELDS), sent);
  }
});

test('the character set stays for later labels, with what it replaces', async () => {
  const field = '^FO20,20^A0N,50^FD5 € $^FS';
  for (const command of ['^CI28', '^CI0,21,36', '^CI13']) {
    assert.equal(await draw(command, field), await draw(command + field), command);
  }
  assert.notEqual(await draw('^CI28', field), await draw(field));
  assert.equal(await draw('^CI28', '^CI0', field), await draw(field));
  // Many programs send it once, and compare labels in ASCII, which look the same
  const printer = createPrinter();
  await printer.receive('^XA^CI28^XZ^XA^FO1,1^FDabc^FS^XZ^XA^FO1,1^FH^FD_C3_A9^FS^XZ^XA^CI2^XZ^XA^FO1,1^FD#^FS^XZ');
  await printer.receive('^XA^CI28^XZ^XA^FO1,1^FB99,2^FDa\\&b^FS^XZ^XA^FO1,1^FDa\\b^FS^XZ');
  assert.deepEqual(printer.zpl, [
    '^XA^FO1,1^FDabc^FS^XZ',
    '^XA^CI28^FO1,1^FH^FD_C3_A9^FS^XZ',
    '^XA^CI2^FO1,1^FD#^FS^XZ',
    '^XA^FO1,1^FB99,2^FDa\\&b^FS^XZ',
    '^XA^CI28^FO1,1^FDa\\b^FS^XZ', // it would be a ¢
  ]);
  for (const wrong of ['^CI', '^CIx', '^CI99'])
    assert.equal(await draw('^CI28', wrong, field), await draw('^CI28', field));
});

test('^MUD with two densities changes the lengths that count for later labels', async () => {
  const printer = createPrinter({ density: '12' });
  await printer.receive(`^XA^MUD,150,300^LH20,30^LS10^XZ^XA${FIELDS}^XZ`);
  assert.equal(printer.zpl[0], `^XA^LH40,60^LS20${FIELDS}^XZ`);
});

test('a font keeps the letter that ^CW gives it, and its file is there for the labels after it', async () => {
  const text = '^FO20,30^AQN,40^FDHamburg^FS';
  const font = '~DYE:TEST.TTF,A,T,4,,00010000';
  const run = async (...labels) => {
    const drawings = [];
    const render = async (zpl) => drawings.push(zpl) && Buffer.from('image');
    const printer = createPrinter({}, { render });
    await printer.receive(font);
    for (const label of labels) await printer.receive(`^XA${label}^XZ`);
    assert.equal(isDefaults(printer.memory.media.defaults), true);
    return drawings.at(-1);
  };
  const expected = `~DYE:TEST,A,T,4,,00010000\n^XA^CWQ,E:TEST.TTF${text}^XZ`;
  for (const before of [`^CWQ,E:TEST.TTF${text}`, '^CWQ,E:TEST.TTF', '^cwq,e:test.ttf']) {
    assert.equal(await run(before, text), expected, before);
  }
  assert.equal(await run('^CWQ,E:TEST.TTF', '^CWQ,E:NONE.TTF', text), `^XA^CWQ,E:NONE.TTF${text}^XZ`);
  assert.equal(await run(text), `^XA${text}^XZ`);
});

test('only what a label needs is written into it, so that equal labels stay equal', async () => {
  const [text, barcode] = ['^FO9,9^A0N,30^FDx^FS', '^FO9,9^BCN,,N^FD1^FS'];
  const secondOf = async (first, second = first, configs = {}) => {
    const printer = createPrinter(configs);
    await printer.receive(`^XA${first}^XZ^XA${second}^XZ`);
    return printer.zpl.at(-1).slice(3, -3);
  };
  for (const zpl of [
    `^LH9,9^LS5^POI^PMY^LRY^FWR^CF0,40^BY3,2,50${text}${barcode}`,
    `${text}^FO9,9^BY3,2.5^BCN,40,N^FD1^FS`,
    `${text}^PON^LS3^FO9,60^FDy^FS`,
    `^PW300${text}`,
    `^MUM^LH2,3^MUD${text}`,
  ]) {
    assert.equal(await secondOf(zpl), zpl);
  }
  for (const [set, zpl, needed] of [
    ['^BY3', text, ''],
    ['^BY3', barcode, '^BY3,3,10'],
    ['^BY3,2,50', `^BY4${barcode}`, '^BY3,2,50'], // the height counts
    ['^BY3', `^BY4,2,20${barcode}`, ''],
    ['^BY3', `${barcode}^BY4,2,20${barcode}`, '^BY3,3,10'],
    ['^LH5,6', '^A0N,30^FDx^FS', '^LH5,6'],
    ['^LH5,6', `^LH7${text}`, '^LH5,6'],
    ['^LH5,6', '^LH0,0^GB9,9,9^FS', ''],
    ['^LRY', `${text}^LRN`, '^LRY'],
    ['^POI', `${text}^PON`, ''],
    ['^LT9', text, '^LT9'],
    ['^LT9', `${text}^LT0`, ''],
    ['^JMB', text, '^JMB'],
    ['^JMB', `^JMA${text}`, ''],
    ['^JMB', `${text}^JMA`, '^JMB'], // after the first ^FS, it does not count for this label
    ['^CFQ,30^CWQ,E:A.TTF', '^FO9,9^FDx^FS', '^CFQ,30,^CWQ,E:A.TTF'],
    ['^CWQ,E:A.TTF', text, ''],
  ]) {
    assert.equal(await secondOf(set, zpl), needed + zpl, `${set} ${zpl}`);
  }
});

test('~JR and ^JU go back to what ^JUS has saved, or to the start', async () => {
  const kept = async (...sent) => {
    const printer = createPrinter({ zplPrinterPaused: true });
    for (const zpl of sent) await printer.receive(zpl);
    const { media, sgd } = printer.memory;
    return {
      set: [media.defaults, media.printWidth, sgd['media.speed'], sgd['media.printmode']],
      files: [...printer.storage.files.keys()].length,
      waiting: printer.status.waiting,
    };
  };
  const graphics = '~DGR:A.GRF,1,1,FF~DGE:B.GRF,1,1,FF';
  const settings = '^XA^LH50,40^PW300^PR4^MMP^XZ';
  const start = (await kept()).set;
  const before = await kept(graphics, settings, `^XA${FIELDS}^XZ`);
  assert.notDeepEqual(before.set, start);
  assert.deepEqual([before.files, before.waiting], [2, 1]);
  assert.deepEqual(await kept(graphics, settings, `^XA${FIELDS}^XZ`, '~JR'), { set: start, files: 1, waiting: 0 });
  assert.deepEqual(await kept(graphics, settings, `^XA${FIELDS}^XZ`, '^XA^JUF^XZ'), { ...before, set: start });
  for (const reset of ['~JR', '^XA^JUR^XZ']) {
    assert.deepEqual((await kept(settings, '^XA^JUS^XZ', '^XA^LH1,1^PW99^PR2^MMT^XZ', reset)).set, before.set, reset);
    assert.deepEqual((await kept(settings, reset)).set, start, reset); // nothing was saved
  }
  assert.deepEqual((await kept('^XA^LH50,40^PW300^PR4^MMP^JUS^XZ', '^XA^JUF^LH1,1^XZ', '~JR')).set, before.set);
  assert.deepEqual((await kept('! U1 setvar "print.tone" "20"\r\n', '~JR')).set, start);
  const printer = createPrinter();
  await printer.receive('~JR');
  assert.deepEqual(printer.told, ['~JR: The printer is reset']);
});

test('^JUS, ^JUR and ^JUF count at their place in a label', async () => {
  const after = async (...sent) => {
    const printer = createPrinter();
    for (const zpl of sent) await printer.receive(zpl);
    const { mode, printWidth, length, defaults } = printer.commands.media.current;
    return [mode, printWidth, length, defaults.LH];
  };
  const set = (mode, number) => `^MM${mode}^PW${number}00^LL${number}00^LH${number},${number}`;
  const [one, two, start] = [['cutter', 100, 100, '1,1'], ['peel off', 200, 200, '2,2'], await after()];
  const saved = `^XA${set('C', 1)}^JUS^XZ`;
  assert.deepEqual(await after(saved, `^XA${set('P', 2)}^JUR^XZ`), one);
  assert.deepEqual(await after(saved, `^XA^JUR${set('P', 2)}^XZ`), two);
  assert.deepEqual(await after(saved, `^XA${set('P', 2)}^JUF^XZ`), start);
  assert.deepEqual(await after(saved, `^XA^JUF${set('P', 2)}^XZ`), two);
  const between = `^XA${set('C', 1)}^JUS${set('P', 2)}^XZ`;
  assert.deepEqual([await after(between), await after(between, '~JR')], [two, one]);
  assert.deepEqual(await after(`^XA${set('C', 1)}^JUS${set('P', 2)}^JUR^XZ`), one);
  assert.deepEqual(await after(`^XA${set('C', 1)}^JUS^JUF${set('P', 2)}^JUS^XZ`, '~JR'), two);
  assert.deepEqual((await after('^XA^MUM^JUS^LH1,1^XZ')).at(-1), '8,8'); // the unit stays

  // What comes after the fields is for the labels after this one
  const printer = createPrinter();
  await printer.receive(`${saved}^XA${set('P', 2)}^XZ^XA${FIELDS}^JUR^XZ^XA${FIELDS}^XZ`);
  assert.deepEqual(printer.zpl, [`^XA^PW200^LH2,2${FIELDS}^JUR^XZ`, `^XA^PW100^LH1,1${FIELDS}^XZ`]);
  await printer.receive(`^XA${FIELDS}^LL300^JUS^XZ^XA^LL99^JUR^XZ`);
  assert.equal(printer.commands.media.length, 300); // as without ^JUS
});

test('a recording and its replay have what ^JUS has saved', async () => {
  const clock = new ManualClock();
  const printer = createPrinter({}, { clock });
  await printer.receive('^XA^LH50,40^JUS^XZ');
  const recorder = new Recorder(printer, { redacted: false });
  await printer.receive(`~JR^XA${FIELDS}^XZ`);
  recorder.stop();
  const recording = JSON.parse(JSON.stringify(recorder.recording));
  assert.equal(findRecordingProblem(recording), null);
  assert.equal((await replay(recording)).match, true);
});

test('the label tells what counts for it, and only a format without fields tells what it has set', async () => {
  const printer = createPrinter();
  await printer.receive(`^XA^LH50,40${FIELDS}^XZ^XA${FIELDS}^XZ`);
  assert.deepEqual(printer.told, []);
  assert.equal(printer.zpl[1], `^XA^LH50,40${FIELDS}^XZ`);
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

test('what ZPL has set can be put back, also in a replay', async () => {
  const clock = new ManualClock(0);
  const printer = createPrinter({}, { clock });
  await printer.receive('^XA^LH50,40^XZ');
  const recorder = new Recorder(printer, { redacted: false });
  const secret = new Recorder(printer);
  const { zplSettings } = printer;
  printer.restoreZplSettings(zplSettings); // changes nothing
  await printer.receive('^XA^LH9,9^FWR^XZ^XA^CC+! U1 setvar "device.friendly_name" "Test"\r\n');
  printer.restoreZplSettings(zplSettings);
  assert.deepEqual(printer.zplSettings, zplSettings);
  await printer.receive(`^XA${FIELDS}^XZ`);
  assert.equal(printer.zpl.at(-1), `^XA^LH50,40${FIELDS}^XZ`);
  recorder.stop();
  const recording = JSON.parse(JSON.stringify(recorder.recording));
  const restored = recording.events.filter(({ type }) => type === 'zpl-settings');
  assert.equal(restored.length, 1);
  assert.equal((await replay(recording)).match, true);
  assert.ok(!JSON.stringify(secret.recording).includes('Test'));
  restored[0].settings.media.defaults = { LH: 5 };
  assert.match(findRecordingProblem(recording), /damaged/);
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
