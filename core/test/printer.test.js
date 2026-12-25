const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { VirtualPrinter, defaults, render } = require('..');

const LABEL = '^XA^FO50,50^A0N,50,50^FDHello^FS^XZ';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isPng = (buffer) => buffer.subarray(1, 4).toString() === 'PNG';
const pngSize = (buffer) => [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];

let folder;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-core-'));
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

function createPrinter(configs, options) {
  const printer = new VirtualPrinter({ ...defaults, ...configs }, options);
  printer.log = [];
  for (const event of ['label', 'saved', 'command', 'render-error', 'save-error', 'rejected']) {
    printer.on(event, (detail) => printer.log.push([event, detail]));
  }
  printer.names = () => printer.log.map(([event]) => event);
  return printer;
}

// Starts the printer on a free port, sends each part, and returns what came back
async function send(printer, parts, { gap = 0, linger = 400 } = {}) {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => probe.once('listening', resolve));
  Object.assign(printer.configs, { host: '127.0.0.1', port: String(probe.address().port) });
  await new Promise((resolve) => probe.close(resolve));
  assert.equal(await printer.start(), null);
  const sock = net.connect(printer.configs.port, '127.0.0.1');
  let reply = '';
  sock.on('data', (data) => (reply += data));
  for (const part of parts) {
    sock.write(part);
    await wait(gap);
  }
  await wait(linger);
  printer.stop();
  return reply;
}

test('labels are rendered offline at the configured size', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('no network request expected'));
  const printer = createPrinter({ width: '50.8', height: '25.4', unit: '3', density: '12' });
  await printer.receive(LABEL);
  const [[event, label]] = printer.log;
  assert.equal(event, 'label');
  assert.ok(isPng(label.image));
  assert.deepEqual(pngSize(label.image), [600, 300]);
  assert.deepEqual([label.zpl, label.width, label.height], [LABEL, 2, 1]);
});

test('every barcode type of the label designer is drawn as bars, not as text', async () => {
  const barcodes = {
    'BCN,80,N': 'ABC123', 'B3N,N,80,N': 'A1', 'BKN,N,80,N,N,A,B': '12345', 'BMN,B,80,N': '123456', 'BZN,40,N': '12345',
    'B5N,40,N': '12345678901', 'BZN,40,N,N,3': '01234567094987654321', 'BEN,80,N': '590123412345',
    'BQN,2,4': 'QA,HELLO', 'BXN,6,200': 'HELLO', 'B7N,8,5': 'HELLO', 'BON,4': 'HELLO',
  };
  const blank = await render('^XA^FO50,50^FD ^FS^XZ', defaults);
  for (const [command, data] of Object.entries(barcodes)) {
    const image = await render(`^XA^FO50,50^${command}^FD${data}^FS^XZ`, defaults);
    const text = await render(`^XA^FO50,50^FD${data}^FS^XZ`, defaults);
    assert.ok(!image.equals(blank) && !image.equals(text), `^${command} has no bars`);
  }
});

test('a last field without ^FS is printed', async () => {
  assert.deepEqual(await render(LABEL.replace('^FS', ''), defaults), await render(LABEL, defaults));
});

test('a PDF is rendered offline', async () => {
  assert.equal((await render(LABEL, defaults, { format: 'pdf' })).subarray(0, 5).toString(), '%PDF-');
});

test('ZPL that prints nothing is reported, and the next label still prints', async () => {
  const printer = createPrinter();
  await printer.receive('^XA^XZ' + LABEL);
  assert.deepEqual(printer.names(), ['render-error', 'label']);
  assert.match(printer.log[0][1].message, /prints nothing/);
});

test('a Labelary server is used when one is set', async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (data) => (body += data));
    req.on('end', () => {
      requests.push([req.url, req.headers.accept, body]);
      if (body.includes('bad')) res.statusCode = 400;
      res.end('from-server');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const printer = createPrinter({ width: '20' }, { labelaryUrl: `http://127.0.0.1:${server.address().port}` });
  await printer.receive(LABEL + '^XA^FDbad^FS^XZ');
  server.close();
  assert.deepEqual(requests[0], ['/v1/printers/8dpmm/labels/15x6/0/', 'image/png', LABEL]);
  assert.deepEqual(printer.names(), ['label', 'render-error']);
  assert.equal(printer.log[0][1].image.toString(), 'from-server');
});

test('commands are answered in order and separated from labels', async () => {
  const printer = createPrinter({ zplPaperOut: 'true', zplPrinterPaused: true, hqesMediaOut: true });
  const replies = [];
  let changed = 0;
  printer.on('config-changed', () => changed++);
  await printer.receive(`~hs${LABEL}~PS~HS~HQES`, (reply) => replies.push(reply.toString()));
  assert.equal(replies.length, 1);
  assert.deepEqual(replies[0].match(/030,\d,\d/g), ['030,1,1', '030,1,0']); // ~PS ended the pause
  assert.match(replies[0], /ERRORS: 1 00000000 00000001/);
  assert.equal(changed, 1);
  assert.equal(printer.status.waiting, 1); // paper is still out
  Object.assign(printer.configs, { zplPaperOut: 'false', hqesMediaOut: false });
  printer.update();
  await printer.printing;
  assert.equal(printer.log.at(-1)[1].zpl, LABEL);
});

test('~HQES can be switched off', async () => {
  const printer = createPrinter({ disableHqes: true });
  await printer.receive('~HQES', () => assert.fail('no reply expected'));
  assert.deepEqual(printer.log, []);
});

test('driver output is kept intact, and base64 is decoded', async () => {
  const printer = createPrinter({ saveLabels: true, path: folder }, { display: false });
  const fromDriver = 'CT~~CD,~CC^~CT~' + LABEL;
  await printer.receive(fromDriver);
  await printer.receive(Buffer.from(LABEL).toString('base64'));
  assert.equal(fs.readFileSync(path.join(folder, 'LBL000001.raw'), 'utf8'), fromDriver);
  assert.equal(fs.readFileSync(path.join(folder, 'LBL000002.raw'), 'utf8'), LABEL);
});

test('saved labels continue after existing files', async () => {
  fs.writeFileSync(path.join(folder, 'LBL000007.png'), 'keep');
  const printer = createPrinter({ saveLabels: 'true', filetype: '1', path: folder, counter: 2 });
  await printer.receive(LABEL);
  printer.configs.filetype = '2';
  await printer.receive(LABEL);
  assert.deepEqual(fs.readdirSync(folder), ['LBL000007.png', 'LBL000008.png', 'LBL000009.pdf']);
  assert.equal(fs.readFileSync(path.join(folder, 'LBL000007.png'), 'utf8'), 'keep');
  assert.equal(printer.configs.counter, 9);
});

test('saving without a folder is reported', async () => {
  const printer = createPrinter({ saveLabels: true, path: 'null' }, { display: false });
  await printer.receive(LABEL);
  assert.deepEqual(printer.names(), ['save-error']);
});

test('a job can arrive in pieces, and its status query is answered', async () => {
  const printer = createPrinter();
  const reply = await send(printer, [LABEL.slice(0, 20), LABEL.slice(20), '~HS'], { gap: 20 });
  assert.match(reply, /^\x02030,/);
  assert.deepEqual(printer.names(), ['command', 'label']);
});

test('labels can be sent by HTTP POST, and other HTTP requests are refused', async () => {
  const printer = createPrinter();
  const label = LABEL.replace('Hello', 'POST OFFICE\r\n\r\n');
  const reply = await send(printer, [`POST / HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n${label}`]);
  assert.match(reply, /^HTTP\/1.1 200 OK/);
  assert.equal(printer.log[0][1].zpl, label);
  assert.match(await send(printer, ['GET / HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n']), /^HTTP\/1.1 500/);
  assert.equal(printer.names().at(-1), 'rejected');
});

test('the connection is closed after a job when it is not kept alive', async () => {
  const printer = createPrinter({ keepTcpSocket: 'false' });
  let closed = false;
  printer.on('disconnected', () => (closed = true));
  printer.on('stopped', () => assert.ok(closed));
  await send(printer, [LABEL]);
});

test('a removed printer drops the labels that are still waiting', async () => {
  const printer = createPrinter();
  const done = printer.receive(LABEL + LABEL);
  printer.remove();
  await done;
  assert.deepEqual(printer.log, []);
});

const PAPER_OUT = { zplPaperOut: 'true' };
const queued = (printer) => {
  let reply;
  printer.receive('~HS', (data) => (reply = data.toString()));
  return reply.split(',')[4];
};
const printedText = (printer) =>
  printer.log.filter(([event]) => event === 'label').map(([, label]) => /FD(.*)\^FS/.exec(label.zpl)[1]);
const label = (text) => LABEL.replace('Hello', text);

test('labels wait while a fault is set, and print in order once every fault is cleared', async () => {
  const printer = createPrinter({ ...PAPER_OUT, zplHeadOpen: true });
  const statuses = [];
  printer.on('status', (status) => statuses.push(status));
  await printer.receive(label('1') + label('2'));
  await printer.receive(label('3'));
  assert.deepEqual(printer.log, []);
  assert.equal(queued(printer), '003');
  assert.deepEqual(printer.status, { waiting: 3, heldBy: ['zplPaperOut', 'zplHeadOpen'] });

  printer.configs.zplPaperOut = false;
  printer.update();
  await printer.printing;
  assert.deepEqual(printedText(printer), []);

  printer.configs.zplHeadOpen = 'false';
  printer.update();
  await printer.printing;
  assert.deepEqual(printedText(printer), ['1', '2', '3']);
  assert.equal(queued(printer), '000');
  assert.deepEqual(statuses, [
    { waiting: 2, heldBy: ['zplPaperOut', 'zplHeadOpen'] },
    { waiting: 3, heldBy: ['zplPaperOut', 'zplHeadOpen'] },
    { waiting: 3, heldBy: ['zplHeadOpen'] },
    { waiting: 0, heldBy: [] },
  ]);
});

test('a fault that occurs while printing holds the remaining labels', async () => {
  const printer = createPrinter();
  printer.once('label', () => (printer.configs.hqesMediaOut = true));
  await printer.receive(label('1') + label('2') + label('3'));
  assert.deepEqual(printedText(printer), ['1']);
  assert.deepEqual(printer.status, { waiting: 2, heldBy: ['hqesMediaOut'] });
});

test('~PP pauses and ~PS resumes, but ~PS does not clear a fault', async () => {
  const printer = createPrinter();
  await printer.receive('~PP' + label('1'));
  assert.equal(printer.status.waiting, 1);
  await printer.receive('~PS');
  await printer.printing;
  assert.deepEqual(printedText(printer), ['1']);
  Object.assign(printer.configs, PAPER_OUT);
  await printer.receive(label('2') + '~PS');
  assert.equal(printer.status.waiting, 1);
});

test('~JA cancels the waiting labels, but not the ones after it', async () => {
  const printer = createPrinter({ zplPrinterPaused: true });
  await printer.receive(label('1'));
  await printer.receive(label('2') + '~JA' + label('3') + '~PS');
  await printer.printing;
  assert.deepEqual(printedText(printer), ['3']);
});

test('warnings and unrelated errors do not stop printing', async () => {
  const printer = createPrinter({ hqesMediaNearEnd: true, hqesCleanPrinthead: true, hqesBadPrintheadElement: true });
  await printer.receive(label('1'));
  assert.deepEqual(printedText(printer), ['1']);
});

test('~HS reports an overheated printhead as over temperature', async () => {
  const printer = createPrinter({ zplHeadTooHot: true });
  let reply;
  await printer.receive('~HS', (data) => (reply = data.toString()));
  assert.match(reply, /,0,1\x03\r\n\x02001/);
});
