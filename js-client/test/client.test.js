// Runs the client against the real server, with labels rendered offline.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { inspect } = require('node:util');
const { ZplPrinter, ZplPrinterError } = require('..');
const { createStore } = require('../../web/server/config-store');
const { createWebServer } = require('../../web/server/server');

const order = (id) => `^XA^FO20,20^A0N,40,40^FDOrder ${id}^FS^FO20,80^BCN,60,N^FD${id}^FS^XZ`;
let folder, server, url, printer;

async function freePort() {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => probe.once('listening', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-client-'));
  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  const { LABELARY_URL, ...env } = process.env;
  server = spawn(process.execPath, [path.join(__dirname, '..', '..', 'web', 'server', 'index.js')], {
    env: { ...env, PORT: String(port), CONFIG_DIR: folder, PASSWORD: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  printer = await new ZplPrinter(url + '/').ready();
  await printer.configure({ host: '127.0.0.1', port: String(await freePort()), width: '2', height: '1' });
  await printer.start();
});

after(async () => {
  if (server) {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
  }
  fs.rmSync(folder, { recursive: true, force: true });
});

beforeEach(async () => {
  await printer.clearFaults();
  await printer.clear();
});

async function sendTcp(to, zpl) {
  const { port } = await to.config();
  const sock = net.connect(Number(port), '127.0.0.1', () => sock.end(zpl));
  await new Promise((resolve, reject) => sock.once('close', resolve).once('error', reject).resume()); // reads replies
}

test('ZPL is printed and checked as it is', async () => {
  const zpl = '^XA^FO20,20^A0N,40,40^FDRack\\north\\top^FS^XZ';
  await printer.print(zpl);
  const label = await printer.waitForLabel();
  assert.deepEqual([label.zpl, label.texts], [zpl, ['Rack\\north\\top']]);
  assert.deepEqual(await printer.check(zpl), []);
});

test('labels sent over TCP can be awaited and read', async () => {
  const waiting = printer.waitForLabels(2, { text: 'Order' });
  // The connection stays open until the job is taken
  const { port } = await printer.config();
  const sock = net.connect(Number(port), '127.0.0.1', () => sock.write(order(1) + order(2)));
  const labels = await waiting;
  sock.destroy();
  assert.deepEqual(
    labels.map((label) => label.texts),
    [['Order 1'], ['Order 2']]
  );
  const label = await printer.waitForLabel({ text: 'Order' });
  assert.deepEqual([label.texts, label.barcodes, label.width, label.height], [['Order 2'], ['2'], 2, 1]);
  assert.equal(label.zpl, order(2));
  assert.equal(label.png.readUInt32BE(16), 406);
  assert.deepEqual(
    (await printer.labels({ barcode: '1' })).map(({ id }) => id),
    [labels[0].id]
  );
});

test('a timeout says what was expected and what was printed', async () => {
  await printer.print(order(7) + '^XA^FO1,1^FDx^FS');
  await assert.rejects(printer.waitForLabel({ barcode: '8', text: 'Order', timeout: 50 }), (err) => {
    assert.ok(err instanceof ZplPrinterError);
    assert.equal(
      err.message,
      [
        '0 of 1 matching labels after 50 ms',
        'Expected: text "Order" and barcode "8"',
        'Not rendered: A label without ^XZ at its end is not printed',
        'Printed:',
        '- text "Order 7", code128 "7"',
      ].join('\n')
    );
    return true;
  });
});

test('faults hold labels, and both status commands report them', async () => {
  await printer.setFaults({ paperOut: true });
  assert.match(await printer.print('~HS~HQES'), /^\x02030,1,[^]*ERRORS: +1 00000000 00000001/);
  await printer.print(order(1));
  assert.deepEqual(await printer.status(), {
    waiting: 1,
    heldBy: ['zplPaperOut', 'hqesMediaOut'],
    reason: 'paper out',
    printing: false,
  });
  await assert.rejects(
    printer.waitForLabel({ timeout: 50 }),
    /does not print: paper out\. Labels waiting: 1\nNothing was printed/
  );
  await printer.clearFaults();
  await printer.waitForLabel({ text: 'Order 1' });
  await assert.rejects(printer.setFaults({ paperout: true }), /Unknown fault "paperout"/);
  for (const fault of [
    'paused',
    'paperOut',
    'headOpen',
    'ribbonOut',
    'headTooHot',
    'motorTooHot',
    'cutterFault',
    'paperJam',
    'rewindFault',
  ]) {
    await printer.setFaults({ [fault]: true });
    assert.notEqual((await printer.status()).reason, '', fault);
    await printer.setFaults({ [fault]: false });
    assert.equal((await printer.status()).reason, '', fault);
  }
});

test('a bad connection only affects TCP, and is cleared with the other faults', async () => {
  const settings = async () => {
    const { tcpDelay, tcpNoReply, tcpDropAfter } = await printer.config();
    return [tcpDelay, tcpNoReply, tcpDropAfter];
  };
  await printer.setFaults({ delay: 60000, noReply: true });
  await printer.setFaults({ dropAfter: 10 });
  assert.deepEqual(await settings(), [60000, true, 10]);
  assert.match(await printer.print('~HS'), /^\x02030,/);
  await assert.rejects(sendTcp(printer, order(1)), /ECONNRESET/);
  await assert.rejects(printer.setFaults({ delay: -1 }), /tcpDelay must be a whole number/);
  await printer.clearFaults();
  assert.deepEqual(await settings(), [0, false, 0]);
  await printer.print(order(2));
  assert.deepEqual(
    (await printer.labels()).map(({ texts }) => texts),
    [['Order 2']]
  );
});

test('a label is checked against a reference image', async (t) => {
  const ci = process.env.CI;
  t.after(() => (ci === undefined ? delete process.env.CI : (process.env.CI = ci)));
  const file = path.join(folder, 'references', 'order.png');
  const files = () => fs.readdirSync(path.dirname(file)).sort();
  await printer.print(order(1) + order(2));
  const [one, two] = await printer.labels();

  process.env.CI = 'true';
  await assert.rejects(one.matchReference(file), /no reference image/);
  delete process.env.CI;
  await one.matchReference(file);
  assert.deepEqual(fs.readFileSync(file), one.png);
  await one.matchReference(file);

  await assert.rejects(two.matchReference(file), /pixels \(.*%\) differ, see .*order\.diff\.png/);
  assert.deepEqual(files(), ['order.actual.png', 'order.diff.png', 'order.png']);
  assert.deepEqual(fs.readFileSync(path.join(folder, 'references', 'order.actual.png')), two.png);
  await two.matchReference(file, { tolerance: 50 });
  assert.deepEqual(files(), ['order.png']);
  await two.matchReference(file, { update: true });
  assert.equal((await two.compare(fs.readFileSync(file))).match, true);

  await printer.configure({ width: '3' });
  await printer.print(order(2));
  await printer.configure({ width: '2' });
  await assert.rejects((await printer.waitForLabel()).matchReference(file), /it is 609x203 pixels instead of 406x203/);
});

const PACK_42 = '^FO60,20^BY2^BCN,60,N^FDPACK-42^FS';
const COVER = '^FO100,10^GB20,80,20^FS';
const sscc = (code, y = 20) => `^FO20,${y}^BY2^BCN,60,N,N,N,D^FD(00)${code}^FS`;

/** Prints fields, and resolves to a function that expects barcodes on the label. */
async function printed(...content) {
  await printer.print(`^XA${content.join('')}^XZ`);
  const label = await printer.waitForLabel();
  return (...expected) => label.matchBarcodes(expected);
}

test('a barcode that is covered does not match, although it is in the ZPL', async () => {
  await (
    await printed(PACK_42)
  )('PACK-42');
  const [readable] = await printer.labels();
  const match = await printed(PACK_42, COVER);
  await assert.rejects(match('PACK-42'), (err) => {
    assert.ok(err instanceof ZplPrinterError);
    assert.equal(
      err.message,
      [
        'The barcodes on the label are not the expected ones',
        'Expected: any "PACK-42"',
        'Read from the image: none',
        'In the ZPL: code128 "PACK-42"',
        'Cannot be read: code128 "PACK-42"',
      ].join('\n')
    );
    return true;
  });
  await assert.rejects(match(), /Expected: none/);

  // The filter finds both labels, so an earlier one can hide that the new one is wrong
  const labels = await printer.waitForLabels(2, { barcode: 'PACK-42' });
  assert.equal(labels[0].id, readable.id);
  await labels[0].matchBarcodes(['PACK-42']);
  const { barcodes, unread } = await labels[1].scan();
  assert.deepEqual([barcodes, unread], [[], [{ type: 'code128', data: 'PACK-42', reason: 'unreadable' }]]);
});

test('an SSCC is compared with the check digit that the printer makes', async () => {
  const match = await printed(sscc('340123450000010017'));
  await match('(00)340123450000010016');
  await assert.rejects(match('(00)340123450000010017'), {
    message: [
      'The barcodes on the label are not the expected ones',
      'Expected: any "(00)340123450000010017"',
      'Read from the image: code128 "(00)340123450000010016"',
      'In the ZPL: code128 "(00)340123450000010017"',
    ].join('\n'),
  });
  // A 0 can stand for the check digit, and the first digits can be zeros
  const two = await printed(sscc('340123450000010010'), sscc('000123450000010010', 110));
  await two('(00)340123450000010016', '(00)000123450000010019');
  assert.deepEqual((await printer.waitForLabel()).barcodes, ['(00)340123450000010010', '(00)000123450000010010']);
});

test('every barcode on a label must be expected, as often as it is there', async () => {
  const match = await printed(PACK_42, '^FO60,110^BCN,60,N^FDPACK-42^FS', '^FO320,20^BQN,2,3^FDQA,PACK-42^FS');
  const [code, qr] = ['code128', 'qrcode'].map((type) => ({ type, data: 'PACK-42' }));
  await match(code, qr, code);
  await match('PACK-42', 'PACK-42', qr);
  for (const wrong of [
    [code, qr],
    [qr, qr, code],
    [code, code, qr, code],
    [code, code, 'PACK-43'],
  ]) {
    await assert.rejects(match(...wrong), /are not the expected ones/);
  }
});

test('a kind of barcode that the reader does not know is only mentioned', async () => {
  const match = await printed(PACK_42, '^FO20,110^B1N,N,50,N^FD123^FS');
  await match('PACK-42');
  await assert.rejects(match('PACK-42', '123'), /\nOf a kind that the reader does not know: code11 "123"$/);
});

test('a barcode reader that fails is not a label without barcodes', async (t) => {
  await printer.print('^XA^FO20,20^A0N,40^FDText^FS^XZ');
  const labels = await (await fetch(`${url}/api/labels`)).text();
  const broken = http.createServer((req, res) => {
    if (!req.url.endsWith('/scan')) res.end(labels);
    else res.writeHead(500).end(JSON.stringify({ error: 'The barcode reader failed: Out of memory' }));
  });
  await new Promise((resolve) => broken.listen(0, '127.0.0.1', resolve));
  t.after(() => broken.close());
  const [label] = await new ZplPrinter(`http://127.0.0.1:${broken.address().port}`).labels();
  await assert.rejects(label.matchBarcodes([]), { status: 500, message: 'The barcode reader failed: Out of memory' });
});

test('a printer of its own does not share labels or faults', async () => {
  const own = await ZplPrinter.create(url, {
    name: 'Own',
    host: '127.0.0.1',
    port: String(await freePort()),
    width: '1',
  });
  await own.setFaults({ paused: true });
  await printer.print(order(1));
  assert.deepEqual(await own.labels(), []);
  assert.equal((await printer.labels()).length, 1);
  await own.clearFaults();
  await sendTcp(own, '~HS');
  await own.stop();
  await assert.rejects(sendTcp(own, '~HS'), /ECONNREFUSED/);
  await own.remove();
  await assert.rejects(own.labels(), { status: 404, message: 'Printer not found' });
  await assert.rejects(printer.remove(), /Only a printer with an ID/);
});

test('a printer that cannot start is not left behind', async () => {
  const { port } = await printer.config();
  await assert.rejects(ZplPrinter.create(url, { host: '127.0.0.1', port }), /EADDRINUSE/);
  assert.equal((await (await fetch(`${url}/api/printers`)).json()).printers.length, 1);
});

test('an emulator that is not there is reported by its address', async () => {
  const nowhere = `http://127.0.0.1:${await freePort()}`;
  await assert.rejects(
    new ZplPrinter(nowhere).ready({ timeout: 0 }),
    (err) => err instanceof ZplPrinterError && err.message.includes(nowhere) && err.message.includes('ECONNREFUSED')
  );
});

test('an emulator that stays silent is given up when the time is over', async (t) => {
  const silent = net.createServer(() => {}).listen(0, '127.0.0.1');
  await new Promise((resolve) => silent.once('listening', resolve));
  t.after(() => silent.close());
  const other = new ZplPrinter(`http://127.0.0.1:${silent.address().port}`);
  const start = Date.now();
  await assert.rejects(other.ready({ timeout: 400.5 }), /no answer after \d+ ms/);
  assert.ok(Date.now() - start < 3000);
});

test('there can be no limit for an emulator that starts', async () => {
  await new ZplPrinter(url).ready({ timeout: Infinity });
});

test('the package can be imported as an ES module', async () => {
  assert.equal((await import('../index.js')).ZplPrinter, ZplPrinter);
});

test('ZPL can be checked without printing it', async () => {
  assert.deepEqual(await printer.check(order(1)), []);
  const [problem] = await printer.check('^XA^FO900,20^FDx^FS^XZ');
  assert.deepEqual([problem.severity, problem.command, problem.line], ['warning', '^FD', 1]);
  assert.deepEqual(await printer.labels(), []);
});

test('an emulator with a password only answers a client that has it', async (t) => {
  const password = 'pässword: 1 €';
  const store = createStore({ file: path.join(folder, 'protected.json') });
  const { server: guarded, printers } = createWebServer({ store, password });
  await new Promise((resolve) => guarded.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    printers.first.stop();
    guarded.close();
  });
  const address = `http://127.0.0.1:${guarded.address().port}`;

  const own = await ZplPrinter.create(address, { password, host: '127.0.0.1', port: String(await freePort()) });
  assert.match(await own.print('~HS'), /^\x02030,/);
  assert.ok(!inspect(own).includes(password));
  assert.equal((await own.config()).password, undefined);
  await own.remove();

  const refused = (message) => (err) =>
    err instanceof ZplPrinterError && err.status === 401 && err.message.includes(address) && message.test(err.message);
  await assert.rejects(new ZplPrinter(address, { password: 'wrong' }).ready(), refused(/refuses the password/));
  await assert.rejects(new ZplPrinter(address).ready(), refused(/needs a password/));
  await assert.rejects(ZplPrinter.create(address, { password: 'wrong' }), refused(/refuses the password/));
});

test('another server than the emulator is reported', async (t) => {
  const other = http.createServer((req, res) => res.writeHead(502).end('<h1>Bad gateway</h1>'));
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  t.after(() => other.close());
  await assert.rejects(new ZplPrinter(`http://127.0.0.1:${other.address().port}`).labels(), (err) => {
    assert.match(err.message, /is not a ZPL printer emulator, or an old version \(GET .*labels\?? returned 502\)/);
    return err instanceof ZplPrinterError && err.status === 502;
  });
});

test('a timeout can have a fraction, and an address needs its http://', async () => {
  await assert.rejects(printer.waitForLabel({ timeout: 100 / 3 }), /0 of 1 matching labels after 33 ms/);
  const address = url.replace('http://', '');
  assert.throws(() => new ZplPrinter(address), {
    name: 'TypeError',
    message: `The address must start with http:// or https://, not "${address}"`,
  });
  await assert.rejects(ZplPrinter.create(address), /must start with http/);
});
