// A label that a full printer refuses changes nothing: no prefixes, no files and no settings
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const { Recorder, VirtualPrinter, defaults, replay } = require('..');

const label = (text) => `^XA^FO10,10^A0N,24^FD${text}^FS^XZ`;
const ONE = label('ONE');
const LIMITS = [{ maxWaitingLabels: 1 }, { maxPendingBytes: ONE.length }];

/** A paused printer in which ONE waits, or an empty one. */
async function create(configs, { isEmpty = false, files } = {}) {
  const settings = { ...defaults, host: '127.0.0.1', port: '0', height: '1', zplPrinterPaused: true, ...configs };
  const printer = new VirtualPrinter(settings, { files });
  printer.changes = 0;
  printer.told = [];
  printer.errors = [];
  printer.on('files-changed', () => printer.changes++);
  printer.on('command', ({ command }) => printer.told.push(command));
  printer.on('render-error', ({ message }) => printer.errors.push(message));
  if (!isEmpty) assert.equal(await printer.receive(ONE), 0);
  return printer;
}

const texts = ({ waitingLabels }) => waitingLabels.map(({ parts }) => /\^FD(.*?)\^FS/.exec(parts.at(-1))[1]);
const names = (printer) => printer.files.map(({ name }) => name);
const current = (printer) => Object.values(printer.commands.prefixes.current).join('');

test('a refused label does not change the prefixes', async () => {
  for (const limit of LIMITS) {
    for (const [change, format] of [
      ['^CT+', '^XA^CT+^FO10,10^A0N,24^FDTWO^FS^XZ'],
      ['^CC/', '^XA^CC//FO10,10/A0N,24/FDTWO/FS/XZ'],
      ['^CD;', '^XA^CD;^FO10;10^A0N;24^FDTWO^FS^XZ'],
      ['^CT+^JUS', '^XA^CT+^JUS^FO10,10^FDTWO^FS^XZ'],
    ]) {
      const printer = await create(limit);
      const recorder = new Recorder(printer, { redacted: false });
      assert.equal(await printer.receive(format), 1, change);
      assert.deepEqual([current(printer), printer.told], ['^~,', []], change);
      await printer.receive('~JA');
      assert.equal(printer.status.waiting, 0, change);
      await printer.receive('~JR'); // back to the saved ones
      assert.equal(current(printer), '^~,', change);
      assert.equal(await printer.receive(ONE), 0);
      assert.deepEqual(texts(printer), ['ONE'], change);
      recorder.stop();
      const { mismatch } = await replay(JSON.parse(JSON.stringify(recorder.recording)));
      assert.equal(mismatch, null, change);
    }
  }
});

test('what comes after a refused label in the same data is read with the prefixes from before it', async () => {
  const printer = await create({ maxWaitingLabels: 2 });
  const refused = '^XA^CC/^CT+/FDno/FS/PQ2/XZ'.replace('^CT', '/CT');
  assert.equal(await printer.receive(`${refused}^XA^CD;^FO1;1^FDTWO^FS^XZ${refused}~HS`), 2);
  assert.deepEqual([texts(printer), current(printer)], [['ONE', 'TWO'], '^~;']); // the accepted one counts
  assert.deepEqual(printer.told, ['~HS', '^CC']);

  // What was sent before the ^XA is not part of the label
  assert.equal(await printer.receive('~CT+^XA^CC//FDno/FS/XZ'), 1);
  assert.equal(current(printer), '^+;');
  assert.equal(await printer.receive('^XA^CC//XZ'), 0); // prints nothing, so it is not refused
  assert.equal(current(printer), '/+;');
  await printer.receive('+JA');
  assert.equal(printer.status.waiting, 0);
});

test('a refused label does not change the prefixes over TCP', async (t) => {
  const printer = await create({ maxWaitingLabels: 1, keepTcpSocket: false });
  assert.equal(await printer.start(), null);
  t.after(() => printer.stop());
  for (const data of ['^XA^CT+^FDTWO^FS^XZ', '~JA']) {
    const sock = net.connect(printer.server.address().port, '127.0.0.1');
    sock.write(data); // the printer closes the connection after the job
    await once(sock.resume(), 'close');
  }
  assert.equal(printer.errors.length, 1);
  assert.deepEqual([printer.status.waiting, current(printer)], [0, '^~,']);
});

const FORMAT = '^XA^DFE:TEST.ZPL^FS^FO5,5^FDSAMPLE^FS^XZ';
const DELETES = '^XA^IDE:TEST.ZPL^FS^FDTWO^FS^XZ';
const SAVES = '^XA^FDTWO^FS^ISE:ABC.GRF,Y^FS^XZ';

test('a refused label neither deletes nor stores files, and an accepted one does', async () => {
  for (const limit of LIMITS) {
    const printer = await create(limit, { isEmpty: true });
    await printer.receive(FORMAT);
    await printer.receive(ONE);
    const { changes } = printer;
    const overwrites = '^XA~DGE:NEW.GRF,1,1,FF^JBE^EG^FDTWO^FS^XZ';
    for (const zpl of [DELETES, SAVES, overwrites]) assert.equal(await printer.receive(zpl), 1, zpl);
    assert.deepEqual([names(printer), printer.changes - changes], [['E:TEST.ZPL'], 0]);
    const restarted = await create({}, { files: JSON.parse(JSON.stringify(printer.storedFiles)), isEmpty: true });
    assert.deepEqual(names(restarted), ['E:TEST.ZPL']);

    await printer.receive('~JA');
    printer.configs.maxPendingBytes = 1000; // these are longer than ONE
    assert.equal(await printer.receive(SAVES), 0);
    assert.deepEqual(names(printer), ['E:TEST.ZPL', 'E:ABC.GRF']);
    await printer.receive('~JA');
    assert.equal(await printer.receive(DELETES), 0);
    assert.deepEqual(names(printer), ['E:ABC.GRF']);
    assert.deepEqual([texts(printer), printer.storedFiles.length], [['TWO'], 1]);
  }
});

test('a full printer still stores and deletes files, also around a refused label', async () => {
  const printer = await create({ maxWaitingLabels: 1 });
  assert.equal(await printer.receive(FORMAT), 0);
  assert.equal(await printer.receive('^XA^FDimage^FS^ISE:ABC.GRF,N^XZ'), 0); // saved, not printed
  assert.deepEqual(names(printer), ['E:TEST.ZPL', 'E:ABC.GRF']);
  assert.equal(await printer.receive('^XA^IDE:ABC.GRF^FS^XZ'), 0);
  assert.deepEqual(names(printer), ['E:TEST.ZPL']);

  const graphic = '~DGE:LOGO.GRF,1,1,FF';
  assert.equal(await printer.receive(`${graphic}${DELETES}^XA^MMP^XZ^XA^IDE:NO.GRF^FS^XZ`), 1);
  assert.deepEqual(names(printer), ['E:TEST.ZPL', 'E:LOGO.GRF']); // the graphic came before the label
  assert.equal(printer.memory.sgd['media.printmode'], 'peel off');
  assert.deepEqual(printer.told.slice(-3), ['~DG', '^MMP', '^IDE:NO.GRF']);
  assert.equal(printer.errors.length, 1);
});

const HELD = { waiting: 1, heldBy: ['zplPaperOut', 'zplPrinterPaused'], full: true };
test('commands with a tilde count when they are received, also within a refused label', async () => {
  for (const [command, setup, status] of [
    ['~JA', { zplPrinterPaused: true }, { waiting: 0, heldBy: ['zplPrinterPaused'] }],
    ['~PP', { zplPrinterPaused: false, zplPaperOut: true }, HELD],
    ['~PS', { zplPaperOut: true }, { waiting: 1, heldBy: ['zplPaperOut'], full: true }],
  ]) {
    const printer = await create({ maxWaitingLabels: 1, ...setup });
    assert.equal(await printer.receive(`^XA${command}^FO10,10^A0N,24^FDTWO^FS^PQ2^XZ`), 1);
    const { heldBy, ...rest } = printer.status;
    assert.deepEqual({ ...rest, heldBy: [...heldBy].sort() }, { ...status, heldBy: status.heldBy.sort() }, command);
    assert.deepEqual(printer.told, [command]);
  }
});
