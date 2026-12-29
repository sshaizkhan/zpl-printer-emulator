// Labels that wait because of a fault survive a restart of the server
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout } = require('node:timers/promises');
const { createStore } = require('../config-store');
const { createWebServer } = require('../server');

let folder, file;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-waiting-'));
  file = path.join(folder, 'waiting-labels', 'printer-1.json');
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

function start() {
  const store = createStore({ file: path.join(folder, 'config.json') });
  const { printers } = createWebServer({ store });
  printers.startAll();
  return { store, printers, printer: printers.first };
}

const label = (text) => `^XA^FO20,20^A0N,30^FD${text}^FS^XZ`;
const texts = ({ labels }) => labels.map(({ fields }) => fields[0]?.data).reverse();
const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));

test('they wait again after a restart, and print in the same order once the fault is cleared', async () => {
  const { store, printer } = start();
  await printer.configure({ zplPaperOut: true });
  await printer.print(label('A') + label('B'));
  await store.finish();

  const restarted = start();
  assert.deepEqual(restarted.printer.printStatus, { waiting: 2, heldBy: ['zplPaperOut'], reason: 'paper out' });
  await restarted.printer.print(label('C'));
  assert.deepEqual(texts(restarted.printer), []);
  await restarted.printer.configure({ zplPaperOut: false });
  await restarted.printer.virtual.printing;
  assert.deepEqual(texts(restarted.printer), ['A', 'B', 'C']);
  await restarted.store.finish();
  assert.equal(fs.existsSync(file), false);
  assert.equal(start().printer.printStatus.waiting, 0);
});

test('they are printed at the start when nothing holds them any more, also if the printer is off', async () => {
  const { store, printer } = start();
  assert.equal(printer.settings.isOn, false);
  await printer.print(`~PP${label('A')}`);
  await store.finish();
  const config = JSON.parse(fs.readFileSync(path.join(folder, 'config.json'), 'utf8'));
  config.printers[0].zplPrinterPaused = false;
  fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify(config));

  const restarted = start();
  await restarted.printer.virtual.printing;
  assert.deepEqual(texts(restarted.printer), ['A']);
  await restarted.store.finish();
  assert.equal(fs.existsSync(file), false);
});

test('a label keeps its size, its graphics and the copies that are left', async () => {
  const { store, printer } = start();
  const graphic = '~DGR:LOGO.GRF,8,1,FF818181818181FF';
  await printer.print(`${graphic}^XA^MNN^PW400^LL300^XZ`);
  // The printer pauses after two of five copies
  await printer.print('^XA^FO9,9^XGR:LOGO.GRF,4,4^FS^FO99,99^A0N,30^SN01,1,Y^FS^PQ5,2^XZ');
  await printer.print('~DGR:LOGO.GRF,8,1,0000000000000000^XA^LL600^XZ'); // does not count for the label before it
  assert.equal(printer.labels.length, 2);
  await store.finish();

  const restarted = start();
  assert.equal(restarted.printer.printStatus.waiting, 3);
  for (let i = 0; i < 2; i++) {
    await restarted.printer.print('~PS'); // it pauses again after four
    await restarted.printer.virtual.printing;
  }
  assert.deepEqual(texts(restarted.printer), ['03', '04', '05']);
  const [newest] = restarted.printer.labels;
  assert.equal(newest.height, printer.labels[0].height);
  assert.match(newest.zpl, /FF818181818181FF/);
});

test('~JA and removing the printer delete them', async () => {
  const { store, printers, printer } = start();
  const second = await printers.add('Second');
  for (const each of [printer, second]) await each.print(`~PP${label('A')}`);
  await store.finish();
  assert.equal(fs.readdirSync(path.dirname(file)).length, 2);
  await printer.print('~JA');
  printers.remove(second.id);
  await store.finish();
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
});

test('labels that come right after a queue are not printed again after a restart', async () => {
  for (const release of ['~JA', '~PS']) {
    const { store, printer } = start();
    await printer.print(`~PP${label('A')}`);
    await store.finish();
    await printer.print(release);
    await printer.virtual.printing;
    // They arrive before the file is written, and are printed until the end
    const [, printed] = [printer.print('~PS'), printer.print(Array.from({ length: 60 }, (_, i) => label(i)).join(''))];
    await printed;
    await store.finish();
    assert.equal(fs.existsSync(file), false, release);
    assert.equal(start().printer.printStatus.waiting, 0);
  }
});

test('labels that print right away are not written, and a queue shares its fonts', async (t) => {
  const { store, printer } = start();
  const write = t.mock.method(store.waiting, '_write');
  await printer.print(label('A') + label('B'));
  assert.equal(store.waiting.saving, null);

  await printer.print(`~DUE:F.TTF,4,${'00'.repeat(4)}~PP`);
  await printer.print('^XA^FO9,9^A@N,30,30,E:F.TTF^FDx^FS^XZ'.repeat(20));
  for (let i = 0; i < 20; i++) await printer.print('~HS');
  await store.finish();
  assert.equal(write.mock.callCount(), 1);
  assert.equal(saved().labels.length, 20);
  assert.equal(saved().texts.length, 2);
  await printer.print('~HS');
  assert.equal(store.waiting.saving, null);
});

test('damaged labels are left out', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const good = {
    parts: [0],
    media: { printWidth: null, length: null, usesLength: false },
    copies: 2,
    printed: 1,
    pauseEvery: 0,
    perSerial: 1,
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const waiting = (content) => {
    fs.writeFileSync(file, content);
    return createStore({ file: path.join(folder, 'config.json') }).waiting.load('printer-1').length;
  };
  for (const content of ['{"labels":[', 'null', '{}']) assert.equal(waiting(content), 0);
  assert.equal(log.mock.callCount(), 3);
  assert.match(log.mock.calls[0].arguments[0], /Failed to load the waiting labels of printer-1/);
  const bad = [{ parts: [1] }, { parts: [] }, { copies: 1 }, { copies: 1e9 }, { perSerial: 0 }, { media: null }];
  const labels = [null, {}, ...bad.map((change) => ({ ...good, ...change })), good];
  assert.equal(waiting(JSON.stringify({ texts: [label('A')], labels })), 1);
});

const windows = process.platform === 'win32'; // there, a signal ends a process at once

test('a server that is stopped keeps the labels that it is printing', { skip: windows }, async (t) => {
  const other = net.createServer().listen(0, '127.0.0.1');
  await once(other, 'listening');
  const { port } = other.address();
  await new Promise((resolve) => other.close(resolve));
  const labels = path.join(folder, 'labels');
  const serials = () =>
    fs.existsSync(labels)
      ? fs.readdirSync(labels).map((name) => /SN(\d+)/.exec(fs.readFileSync(path.join(labels, name), 'utf8'))?.[1])
      : [];
  const variables = { CONFIG_DIR: folder, SAVE_LABELS: 'true', LABELS_PATH: labels, PORT: port, PASSWORD: '' };
  const until = async (isTrue) => {
    for (let i = 0; !(await isTrue()); i++) {
      assert.ok(i < 400, 'It took too long');
      await setTimeout(50);
    }
  };
  const url = `http://127.0.0.1:${port}/api`;
  const run = async () => {
    const server = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
      env: { ...process.env, ...variables },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    t.after(() => server.kill('SIGKILL'));
    await until(() => fetch(`${url}/health`).catch(() => false));
    return async () => {
      server.kill('SIGTERM');
      await once(server, 'exit');
    };
  };

  const stop = await run();
  const body = '^XA^FO10,10^A0N,30^SN001,1,Y^FS^PQ200^XZ';
  fetch(`${url}/print`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body }).catch(() => {});
  await until(() => serials().length > 5);
  await stop();
  const before = serials().length;
  assert.ok(before < 200, 'it printed everything before it ended');

  const stopAgain = await run();
  await until(() => serials().length >= 200);
  await stopAgain();
  assert.deepEqual(
    serials(),
    Array.from({ length: 200 }, (_, i) => String(i + 1).padStart(3, '0'))
  );
});

test('labels and files that cannot be saved are named, and saved at the latest at the stop', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const folders = ['stored-files', 'waiting-labels'].map((name) => path.join(folder, name));
  for (const file of folders) fs.writeFileSync(file, 'a file where the folder should be');
  const { store, printers, printer } = start();
  const messages = [];
  printers.broadcast = (name, data) => name === 'notification' && messages.push(data.text);
  await printer.configure({ zplPaperOut: true });
  await printer.print(`^XA^DFE:F.ZPL^FS^FO9,9^FN1^FS^XZ${label('A')}`);
  await printers.finish(); // tries it twice, and tells it once
  const { saveErrors } = printer.currentStatus;
  assert.match(saveErrors.join('\n'), /^Stored files not saved: E.*\nWaiting labels not saved: E.*$/);
  assert.deepEqual([messages.sort(), log.mock.callCount()], [saveErrors, 2]);
  printer.clearLabels(); // these are errors of labels
  assert.deepEqual(printer.currentStatus.saveErrors, saveErrors);

  for (const file of folders) fs.rmSync(file);
  await store.finish();
  assert.equal(printer.currentStatus.saveErrors, undefined);
  const restarted = start().printer;
  assert.deepEqual([restarted.printStatus.waiting, restarted.files[0].name], [1, 'E:F.ZPL']);
});

test('what does not fit on a full disk is saved later, without labels that were printed meanwhile', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store, printer } = start();
  await printer.configure({ zplPaperOut: true });
  const { writeFile } = fs.promises;
  const write = t.mock.method(fs.promises, 'writeFile', async (name) => {
    await writeFile(name, '{"texts":');
    throw new Error('ENOSPC: no space left on device');
  });
  await printer.print(label('A') + label('B'));
  await store.finish();
  assert.deepEqual(printer.currentStatus.saveErrors, ['Waiting labels not saved: ENOSPC: no space left on device']);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []); // half a file only takes room

  await printer.print('^XA^FO9,9^GB9,9^FS^PQ2,1^XZ');
  await printer.configure({ zplPaperOut: false }); // it pauses after one of the two
  await printer.virtual.printing;
  write.mock.restore();
  await store.finish();
  assert.deepEqual(
    [printer.currentStatus.saveErrors, saved().labels.length, saved().labels[0].printed],
    [undefined, 1, 1]
  );
});
