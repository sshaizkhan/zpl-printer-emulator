const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { VirtualPrinter, defaults, fields, render } = require('..');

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
    'BCN,80,N': 'ABC123',
    'B3N,N,80,N': 'A1',
    'BKN,N,80,N,N,A,B': '12345',
    'BMN,B,80,N': '123456',
    'BZN,40,N': '12345',
    'B5N,40,N': '12345678901',
    'BZN,40,N,N,3': '01234567094987654321',
    'BEN,80,N': '590123412345',
    'BQN,2,4': 'QA,HELLO',
    'BXN,6,200': 'HELLO',
    'B7N,8,5': 'HELLO',
    'BON,4': 'HELLO',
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

test('completes barcode data like a printer', async () => {
  const field = (barcode, data) => render(`^XA^FO50,50^BY3${barcode}^FD${data}^FS^XZ`, defaults);
  // The check character of Code 39 is asked for with Y
  assert.deepEqual(await field('^B3N,Y,100', 'BIN 7'), await field('^B3N,N,100', 'BIN 7B'));
  // Interleaved 2 of 5 needs pairs of digits
  assert.deepEqual(await field('^B2N,100', '12345'), await field('^B2N,100', '012345'));
  // UPC-E is given as manufacturer and product, without the number system
  assert.deepEqual(await field('^B9N,100', '1230000045'), await field('^B9N,100', '01230000045'));
});

test('a PDF is rendered offline', async () => {
  assert.equal((await render(LABEL, defaults, { format: 'pdf' })).subarray(0, 5).toString(), '%PDF-');
});

test('ZPL that prints nothing is reported, and the next label still prints', async () => {
  const printer = createPrinter();
  await printer.receive('^XA^FO1,1^FD^FS^XZ' + LABEL);
  assert.deepEqual(printer.names(), ['render-error', 'label']);
  assert.match(printer.log[0][1].message, /prints nothing/);
});

test('only ^XA...^XZ with something to print becomes a label', async () => {
  const setup = '^XA~TA000~JSN^LT0^MNW^MTT^PON^LH0,0^PR4,4^JUS^LRN^CI0^XZ';
  const store = '^XA^DFR:A.ZPL^FS^FO1,1^FN1^FDx^FS^XZ';
  for (const zpl of ['~JR', '^XA^XZ', '^XA^PH^XZ', setup, store, '^XA^IDR:A.GRF^FS^XZ', 'no ZPL', '^XZ', '^PW812']) {
    const printer = createPrinter({ zplPaperOut: true, saveLabels: true, path: folder, filetype: '3' });
    await printer.receive(zpl);
    assert.deepEqual(printer.names(), ['command'], zpl);
    assert.match(printer.log[0][1].message, /^Ignored/);
    assert.equal(printer.status.waiting, 0);
  }
  assert.deepEqual(fs.readdirSync(folder), []);
});

test('fields outside ^XA and ^XZ are reported and not printed', async () => {
  const field = '^FO50,50^FDHello^FS';
  const run = async (zpl) => {
    const printer = createPrinter();
    await printer.receive(zpl);
    return printer.log;
  };
  const log = await run(`${field}^XZ${field}${LABEL}^XA${field}`);
  assert.deepEqual(
    log.map(([event, detail]) => [event, detail.message ?? detail.zpl]),
    [
      ['render-error', 'Fields without ^XA before them are not printed'],
      ['render-error', 'Fields without ^XA before them are not printed'],
      ['render-error', 'A label without ^XZ at its end is not printed'],
      ['label', LABEL],
    ]
  );
});

test('the output of a Zebra driver prints one label, with the graphic sent before it', async () => {
  const graphic = '~DGR:A.GRF,8,1,FF818181818181FF';
  const printer = createPrinter();
  await printer.receive(`CT~~CD,~CC^~CT~^XA~TA000^MNW^XZ${graphic}^XA^FO5,5^XGR:A.GRF,9,9^FS^XZ^XA^IDR:A.GRF^FS^XZ`);
  assert.deepEqual(printer.names(), ['command', 'command', 'label']);
  const [, { zpl, image }] = printer.log.at(-1);
  assert.ok(zpl.startsWith(graphic));
  assert.ok(!image.equals(await render('^XA^FO5,5^FD ^FS^XZ', defaults)));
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
  assert.match(replies[0], /ERRORS: +1 00000000 00000001\r\nWARNINGS: +0 00000000 00000000\x03$/);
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

test('a label that arrives slowly is printed once, and complete', async () => {
  const printer = createPrinter();
  await send(printer, [LABEL.slice(0, 20), LABEL.slice(20)], { gap: 250 });
  assert.deepEqual(printer.names(), ['label']);
  assert.equal(printer.log[0][1].zpl, LABEL);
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

async function ask(printer, data) {
  let reply = null;
  await printer.receive(data, (response) => (reply = response.toString()));
  return reply;
}

test('~HS has the field widths of a Zebra printer and the label length', async () => {
  const printer = createPrinter({ height: '1' });
  const lines = ['030,0,0,0203,000,0,0,0,000,0,0,0', '001,0,0,0,1,2,0,0,00000000,1,000', '0000,0'];
  assert.equal(await ask(printer, '~HS'), lines.map((line) => `\x02${line}\x03\r\n`).join(''));
  assert.equal(await ask(printer, '! U1 getvar "device.host_status"\r\n'), `"${lines.join('\r\n')}"`);
});

test('~HQES tells whether there is an error, and whether the printer is paused', async () => {
  assert.match(await ask(createPrinter(), '~HQES'), /ERRORS: +0 00000000 00000000/);
  const printer = createPrinter({ zplPrinterPaused: true, hqesRibbonOut: true, hqesCutterFault: true });
  assert.match(await ask(printer, '~HQES'), /ERRORS: +1 00000000 0001000A/);
});

test('the printer identifies itself with its settings', async () => {
  const printer = createPrinter({ model: 'ZD420', firmware: 'V84.1', serialNumber: 'ABC1' });
  assert.equal(await ask(printer, '~HI'), '\x02ZD420,V84.1,8,8192KB\x03\r\n');
  assert.equal(await ask(printer, '~HM'), '\x028192,6144,6144\x03\r\n');
  assert.equal(await ask(printer, '~HQSN'), '\x02SERIAL NUMBER\r\nABC1\x03');
  assert.equal(await ask(printer, '! U1 getvar "device.unique_id"\r\n'), '"ABC1"');
  assert.match(await ask(printer, '^XA^HH^XZ'), /\r\n {2}V84.1 <- {12}FIRMWARE\r\n/);
  const other = createPrinter({ port: '9101' });
  assert.equal(
    await ask(other, '~HQSN~HQHA'),
    '\x02SERIAL NUMBER\r\nEMU00009101\x03\x02MAC ADDRESS\r\n02:00:00:00:23:8d\x03'
  );
});

test('a ~HQ report that does not exist is not answered or printed', async () => {
  const printer = createPrinter();
  assert.equal(await ask(printer, '~HQXX'), null);
  assert.deepEqual(printer.names(), ['command']);
});

test('the odometer counts printed labels, not waiting ones', async () => {
  const printer = createPrinter();
  await printer.receive(LABEL + LABEL + '~PP');
  await printer.receive('~PS');
  await printer.printing;
  await printer.receive('~PP' + LABEL);
  assert.equal(await ask(printer, '! U1 getvar "odometer.total_label_count"\r\n'), '"2"');
  assert.match(await ask(printer, '~HQOD'), /\r\nTOTAL NONRESETTABLE: {9}12 "\r\n/);
});

test('^HH and ^HW are answered, and only a real label around them is printed', async () => {
  const printer = createPrinter();
  assert.match(
    await ask(printer, '^XA\n^HWE:*.FNT\n^XZ'),
    /^\x02\r\n- DIR E:\*\.FNT\r\n\* E:TT0003M_\.FNT {2}169188 {5}\r\n\r\n- +\d+ bytes free/
  );
  assert.doesNotMatch(await ask(printer, '^XA^HWR:*.*^XZ'), /TT0003M_/);
  assert.doesNotMatch(await ask(printer, '^XA^HWE:A?.*^XZ'), /TT0003M_/);
  assert.ok(!printer.names().includes('label') && !printer.names().includes('render-error'));
  await printer.receive('^XA^HH^XZ' + LABEL + LABEL.replace('^XZ', '^HH^XZ'));
  assert.deepEqual(
    printer.log.filter(([event]) => event === 'label').map(([, { zpl }]) => zpl),
    [LABEL, LABEL]
  );
});

test('Set-Get-Do settings can be read and changed', async () => {
  const printer = createPrinter();
  const get = (name) => ask(printer, `! U1 getvar "${name}"\r\n`);
  assert.equal(await get('device.languages'), '"hybrid_xml_zpl"');
  assert.equal(await get('head.latch'), '"ok"');
  assert.equal(await get('constructor'), '"?"');
  assert.equal(await ask(printer, '! U1 setvar "media.speed" "6"\r\n! U1 getvar "media.speed"\r\n'), '"6"');
  assert.match(await ask(printer, '^XA^HH^XZ'), / 6 IPS +PRINT SPEED/);
  for (const line of [
    'setvar "media.speed" "99"',
    'setvar "head.latch" "open"',
    'setvar "constructor" "x"',
    'setvar "media.speed"',
  ]) {
    assert.equal(await ask(printer, `! U1 ${line}\r\n`), null);
    assert.match(printer.log.at(-1)[1].message, /^Ignored/);
  }
  assert.equal(await get('media.speed'), '"6"');
  assert.match(await ask(printer, '! U1 do "file.dir" "E:"\r\n'), /TT0003M_/);
  assert.ok(!printer.names().includes('render-error'));
});

test('a Set-Get-Do command without a line end is not answered', async () => {
  const printer = createPrinter();
  assert.equal(await ask(printer, '! U1 getvar "appl.name"'), null);
  assert.match(printer.log[0][1].message, /new line/);
});

test('Set-Get-Do can pause and resume the printer', async () => {
  const printer = createPrinter();
  await printer.receive('! U1 do "device.pause" ""\r\n' + LABEL);
  assert.equal(printer.status.waiting, 1);
  await printer.receive('! U1 setvar "device.unpause" ""\r\n');
  await printer.printing;
  assert.equal(printer.names().at(-1), 'label');
});

test('the texts and barcodes of a label are listed', () => {
  const list = (zpl) => fields(zpl).map(({ type, data }) => [type, data]);
  assert.deepEqual(fields('^XA^FX note^FO50,60^A0N,40,40^FDa~b, c^FS\n^FT10^BY3^BCN,80,Y^FD>:AB>8C>012^FS^XZ'), [
    { type: 'text', data: 'a~b, c', x: 50, y: 60 },
    { type: 'code128', data: 'AB\x1dC>12', x: 10, y: 0 },
  ]);
  assert.deepEqual(list('^xa^fo1,1^bqn,2,6^fdQA,https://x.y^fs^FO1,1^BQN,2,6^FDMM,Ahi^FS^xz'), [
    ['qrcode', 'https://x.y'],
    ['qrcode', 'hi'],
  ]);
  assert.deepEqual(list('^XA^FO1,1^FH^FDCaf_C3_A9 _5E^FS^FO1,1^FH#^FD#41_42^FS^XZ'), [
    ['text', 'Café ^'],
    ['text', 'A_42'],
  ]);
  assert.deepEqual(list('^XA^FO1,1^FB200,2^FDone\\&two^FS^FO1,1^SN007,1,Y^FS^FO1,1^GB9,9,9^FS^XZ'), [
    ['text', 'one\ntwo'],
    ['text', '007'],
  ]);
  assert.deepEqual(list('^XA^FO1,1^BEN^FD123^FO2,2^FDno end^XZ^XA^FO1,1^FDnext^FS^XZ'), [
    ['ean13', '123'],
    ['text', 'no end'],
    ['text', 'next'],
  ]);
});
