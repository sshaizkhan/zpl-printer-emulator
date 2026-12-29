// Limits for what a printer keeps: maxPendingBytes and maxWaitingLabels
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const { Recorder, VirtualPrinter, defaults, replay } = require('..');

const label = (text, copies = 1) => `^XA^FO50,50^A0N,50,50^FD${text}^FS^PQ${copies}^XZ`;

function create(configs, options) {
  const printer = new VirtualPrinter({ ...defaults, host: '127.0.0.1', port: '0', ...configs }, options);
  printer.printed = [];
  printer.errors = [];
  printer.statuses = [];
  printer.on('label', ({ zpl }) => printer.printed.push(/\^FD(.*)\^FS/.exec(zpl)[1]));
  printer.on('render-error', ({ message }) => printer.errors.push(message));
  printer.on('status', (status) => printer.statuses.push(status));
  return printer;
}

async function connect(t, printer) {
  if (!printer.running) {
    assert.equal(await printer.start(), null);
    t.after(() => printer.stop());
  }
  const sock = net.connect(printer.server.address().port, '127.0.0.1');
  sock.on('error', () => {});
  await once(sock, 'connect');
  return sock;
}

const closed = (sock) => new Promise((resolve) => sock.on('close', resolve)); // also after an error

const change = (printer, configs) => {
  Object.assign(printer.configs, configs);
  printer.update();
};
const reply = async (printer, zpl) => {
  let text = '';
  await printer.receive(zpl, (response) => (text += response));
  return text;
};
const bufferFull = async (printer) => (await reply(printer, '~HS')).split(',')[5];

test('a printer takes labels up to its limit, and refuses more until some are printed', async () => {
  const printer = create({ zplPaperOut: true, maxWaitingLabels: 3 });
  assert.equal(await printer.receive(label('a', 2)), 0);
  assert.equal(await bufferFull(printer), '0');
  assert.equal(await printer.receive(label('b', 2)), 1); // one copy too many, so none is taken
  assert.equal(await printer.receive(label('c') + label('d')), 1);
  assert.equal(printer.status.waiting, 3);
  assert.equal(await bufferFull(printer), '1');
  assert.deepEqual(printer.statuses.at(-1), { waiting: 3, heldBy: ['zplPaperOut'], full: true });
  assert.deepEqual(printer.errors, [
    'A label is not printed, because the printer is full: 2 of at most 3 labels wait, and it has 2',
    'A label is not printed, because the printer is full: 3 of at most 3 labels wait, and it has 1',
  ]);

  change(printer, { zplPaperOut: false });
  await printer.printing;
  assert.deepEqual(printer.printed, ['a', 'a', 'c']);
  assert.deepEqual(printer.statuses.at(-1), { waiting: 0, heldBy: [] });
  assert.equal(printer.pendingBytes, 0);
  assert.equal(await printer.receive(label('e', 3)), 0);
});

test('cancelling makes room, and another printer has its own', async () => {
  const [one, two] = [1, 2].map(() => create({ zplPaperOut: true, maxWaitingLabels: 1 }));
  await one.receive(label('a'));
  assert.equal(await two.receive(label('b')), 0);
  assert.equal(await one.receive(label('c')), 1);
  await one.receive('~JA');
  assert.equal(one.pendingBytes, 0);
  assert.equal(await one.receive(label('d')), 0);
});

test('waiting labels count by their size too, also after a restart', async () => {
  const size = label('a').length;
  const printer = create({ zplPaperOut: true, maxPendingBytes: 2 * size });
  assert.equal(await printer.receive(label('a') + label('b')), 0);
  assert.equal(await printer.receive(label('c')), 1);
  assert.match(printer.errors[0], new RegExp(`at most ${2 * size} bytes, and the label has ${size}$`));

  // A lower limit keeps what is there
  const configs = { zplPaperOut: true, maxPendingBytes: size, maxWaitingLabels: 1 };
  const next = create(configs, { waiting: printer.waitingLabels });
  assert.deepEqual([next.status.waiting, next.pendingBytes], [2, 2 * size]);
  assert.equal(await next.receive(label('d')), 1);
  change(next, { zplPaperOut: false });
  await next.printing;
  assert.deepEqual([next.printed, next.pendingBytes], [['a', 'b'], 0]);
  assert.equal(await next.receive(label('e')), 0);
});

test('a connection that sends too much is reset, and what was complete is printed', async (t) => {
  const printer = create({ maxPendingBytes: 200 });
  const [sock, other] = [await connect(t, printer), await connect(t, printer)];
  let received = once(printer, 'received');
  sock.write(`${label('a')}^XA^FD`);
  await received;
  received = once(printer, 'received');
  other.write('^XA');
  await received;
  const printed = once(printer, 'label');
  sock.write('x'.repeat(200 + 1024));
  await Promise.all([closed(sock), printed]);
  assert.deepEqual(printer.printed, ['a']);
  assert.equal(printer.errors.length, 1);
  assert.match(printer.errors[0], /was reset, because the printer is full: it keeps at most 200 bytes$/);
  assert.equal(printer.pendingBytes, 3); // of the other connection, which is still open
  other.write('^FO9,9^FDb^FS^XZ');
  await once(printer, 'label');
  await printer.printing;
  assert.deepEqual([printer.printed, printer.pendingBytes], [['a', 'b'], 0]);
});

test('delayed data counts until it is handled, and is gone when the printer is switched off', async (t) => {
  const size = label('a').length;
  const printer = create({ tcpDelay: 60000, maxPendingBytes: size + 1 });
  (await connect(t, printer)).write(label('a'));
  await once(printer, 'received');
  const sock = await connect(t, printer);
  sock.write('x'.repeat(1026)); // one byte and the room of commands are left
  await closed(sock);
  assert.equal(printer.pendingBytes, size + 1 + 1024);
  printer.stop();
  assert.equal(printer.pendingBytes, 0);
});

test('0 is no limit', async () => {
  const printer = create({ zplPaperOut: true, maxPendingBytes: '0', maxWaitingLabels: 0 });
  assert.equal(await printer.receive(label('a', 1000)), 0);
  assert.equal(await bufferFull(printer), '0');
});

const PRINT = '^XA^FO10,10^A0N,24^FDabc^FS^XZ';

/** Sends the parts to a printer with this label in 30 bytes, and tells what came of it. */
async function sendWhenFull(t, parts, configs) {
  const full = create({ zplPrinterPaused: true, maxPendingBytes: PRINT.length, keepTcpSocket: true, ...configs });
  await full.receive(PRINT);
  assert.equal(full.status.full, true);
  const sock = await connect(t, full);
  let received = '';
  let isReset = false;
  sock.on('data', (data) => (received += data));
  const whenClosed = closed(sock);
  full.on('trace', ({ type }) => (isReset ||= type === 'dropped'));
  let highest = 0;
  full.on('received', () => (highest = Math.max(highest, full.pendingBytes)));
  for (const part of parts) {
    const arrived = new Promise((resolve) => full.on('trace', ({ type }) => type === 'received' && resolve()));
    sock.write(part);
    await arrived;
    // Longer than the silence that ends a job. Only the commands with a tilde can have it in the middle.
    const pause = parts.at(-1) !== part && part.startsWith('!') ? 20 : 150;
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  await full.printing;
  await new Promise(setImmediate);
  if (isReset) await whenClosed; // a slow computer needs time until the client notices
  sock.destroy();
  return { full, received, isReset, highest };
}

test('a full printer still tells its status, goes on and cancels over TCP', async (t) => {
  const cases = [
    ['~HS'],
    ['~PS'],
    ['~JA'],
    ['~', 'HS'],
    ['~P', 'S'],
    ['~J', 'A'],
    ['! U1 getvar "device.', 'status"\r\n'],
  ];
  await Promise.all(
    cases.map(async (parts) => {
      const command = parts.join('');
      const { full, received, isReset, highest } = await sendWhenFull(t, parts);
      assert.equal(isReset, false, command);
      assert.deepEqual(full.errors, [], command);
      if (command === '~HS') assert.equal(received.split(',')[5], '1');
      if (command === '~HS') assert.equal(full.status.waiting, 1);
      if (command === '~PS' || command === '~JA') {
        assert.deepEqual(full.status.waiting, 0);
        assert.equal(full.status.full, undefined);
        assert.equal(full.pendingBytes, 0);
        assert.deepEqual(full.printed, command === '~PS' ? ['abc'] : []);
        assert.equal(await full.receive(PRINT), 0); // there is room again
      }
      assert.ok(highest <= PRINT.length + 1024);
    })
  );
  const outOfPaper = await sendWhenFull(t, ['~JA'], { zplPrinterPaused: false, zplPaperOut: true });
  assert.deepEqual([outOfPaper.isReset, outOfPaper.full.status], [false, { waiting: 0, heldBy: ['zplPaperOut'] }]);
});

test('commands that come together with labels are handled first when the printer is full', async (t) => {
  const label2 = PRINT.replace('abc', 'xyz');
  const [cancelled, refused, before, tooMany, commands] = await Promise.all([
    sendWhenFull(t, [`~JA${label2}~PS`]),
    sendWhenFull(t, [`~HS${label2}`]),
    sendWhenFull(t, [`${label2}~JA`]), // these are print data, up to the first command
    sendWhenFull(t, [`~JA${label2.repeat(3)}`]), // cancelling makes room, but only for one
    sendWhenFull(t, ['~HS'.repeat(1000)]),
  ]);
  assert.deepEqual([cancelled.isReset, cancelled.full.printed], [false, ['xyz']]);
  assert.deepEqual([refused.isReset, refused.full.status.waiting, refused.full.errors.length], [true, 1, 1]);
  assert.deepEqual([before.isReset, before.full.status.waiting], [true, 1]);
  assert.deepEqual([tooMany.isReset, tooMany.full.status.waiting], [true, 1]);
  assert.match(tooMany.full.waitingLabels[0].parts[0], /xyz/);
  assert.ok(commands.highest <= 2 * PRINT.length + 1024);
  for (const { full } of [cancelled, refused, before, tooMany, commands]) {
    assert.ok(full.pendingBytes <= PRINT.length);
  }

  const fits = await sendWhenFull(t, [`~JA${label2}`]);
  assert.deepEqual([fits.isReset, fits.full.status.waiting, fits.full.pendingBytes], [false, 1, PRINT.length]);
  assert.match(fits.full.waitingLabels[0].parts[0], /xyz/);
});

test('labels count with their bytes in UTF-8, also after a restart', async () => {
  for (const [text, characters, bytes] of [
    ['東京東京東京東京', 35, 51],
    ['abcdefgh', 35, 35],
    ['Größe 😀!', 36, 40], // the last one is a pair of surrogates
  ]) {
    const zpl = `^XA^FO10,10^A0N,24^FD${text}^FS^XZ`;
    assert.deepEqual([zpl.length, Buffer.byteLength(zpl)], [characters, bytes]);
    for (const maxPendingBytes of new Set([1, 35, 50, bytes - 1])) {
      if (maxPendingBytes >= bytes) continue;
      const printer = create({ zplPaperOut: true, maxPendingBytes });
      assert.equal(await printer.receive(zpl), 1);
      assert.deepEqual([printer.pendingBytes, printer.status.waiting], [0, 0]);
    }

    const printer = create({ zplPaperOut: true, maxPendingBytes: bytes });
    const queued = [];
    printer.on('trace', (event) => event.type === 'queued' && queued.push(event.bytes));
    assert.equal(await printer.receive(zpl), 0);
    assert.deepEqual([queued, printer.pendingBytes, printer.status.full], [[bytes], bytes, true]);
    const waiting = JSON.parse(JSON.stringify(printer.waitingLabels));
    await printer.receive('~JA');
    assert.equal(printer.pendingBytes, 0);
    assert.equal(await printer.receive(zpl), 0);
    change(printer, { zplPaperOut: false });
    await printer.printing;
    assert.deepEqual([printer.printed, printer.pendingBytes], [[text], 0]);

    const next = create({ maxPendingBytes: 1 }, { waiting }); // a lower limit does not remove it
    assert.equal(next.pendingBytes, bytes);
    next.update();
    await next.printing;
    assert.deepEqual([next.printed, next.pendingBytes], [[text], 0]);
  }
});

/** Like sendWhenFull(), with a delay and what comes after it: { full, isReset, printed }. pause: between the parts */
async function sendWithDelay(t, parts, { pause = 0, other, ...configs } = {}) {
  const limits = { maxPendingBytes: PRINT.length, tcpDelay: 200, ...configs };
  const full = create({ zplPrinterPaused: true, keepTcpSocket: true, ...limits });
  await full.receive(PRINT);
  const sock = await connect(t, full);
  let isReset = false;
  const whenClosed = closed(sock.resume());
  full.on('trace', ({ type, reason }) => (isReset ||= type === 'dropped' && reason === 'full'));
  let highest = 0;
  full.on('trace', () => (highest = Math.max(highest, full.pendingBytes)));
  for (const part of parts) {
    const arrived = new Promise((resolve) => full.on('trace', ({ type }) => type === 'received' && resolve()));
    sock.write(part);
    await arrived;
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
  }
  if (other) (await connect(t, full)).write(other);
  await new Promise((resolve) => setTimeout(resolve, 900));
  const { errors } = full;
  change(full, { zplPrinterPaused: false });
  await full.printing;
  const { pendingBytes } = full;
  if (isReset) await whenClosed;
  sock.destroy();
  return { full, isReset, printed: full.printed, errors, highest, pendingBytes };
}

test('with a delay, it is only known after a cancel whether a label fits', async (t) => {
  const next = PRINT.replace('abc', 'xyz');
  const tooLarge = PRINT.replace('abc', 'x'.repeat(40));
  const [together, apart, inPieces, later, short, second, large, twice, refused, gone] = await Promise.all([
    sendWithDelay(t, [`~JA${next}`]),
    sendWithDelay(t, ['~JA', next], { pause: 20 }),
    sendWithDelay(t, ['~J', `A${next.slice(0, 9)}`, next.slice(9, 20), next.slice(20)], { pause: 20 }),
    sendWithDelay(t, ['~JA', next], { pause: 150 }), // the cancel is a job of its own by then
    sendWithDelay(t, [`~JA${next}`], { keepTcpSocket: false }),
    sendWithDelay(t, [`~JA${next}`], { other: '~HS' }),
    sendWithDelay(t, [`~JA${tooLarge}`]),
    sendWithDelay(t, [`~JA${next}`, next], { pause: 20 }),
    sendWithDelay(t, [`~HS${next}`]), // makes no room
    sendWithDelay(t, [`~JA${next}`], { tcpDelay: 0 }),
  ]);
  for (const { printed, errors, pendingBytes, highest } of [together, apart, inPieces, later, short, second, gone]) {
    assert.deepEqual([printed, errors, pendingBytes], [['xyz'], [], 0]);
    assert.ok(highest <= 2 * PRINT.length + 1024);
  }
  assert.equal(together.isReset, false);
  for (const [{ printed, errors, isReset, pendingBytes }, complete] of [
    [large, []],
    [twice, ['xyz']], // the first one fits
  ]) {
    assert.deepEqual([printed, isReset, errors.length, pendingBytes], [complete, true, 1, 0]);
    assert.match(errors[0], /was reset, because the printer is full/);
  }
  assert.deepEqual([refused.printed, refused.isReset, refused.errors.length], [['abc'], true, 1]);
});

test('what connections send while the printer is full is limited for all of them together', async (t) => {
  const printer = create({ zplPrinterPaused: true, maxPendingBytes: 60, tcpDelay: 60000, keepTcpSocket: true });
  await printer.receive(PRINT);
  await printer.receive(PRINT);
  let resetCount = 0;
  printer.on('trace', ({ type }) => type === 'dropped' && resetCount++);
  const socks = [];
  const sent = `~JA${PRINT}`.padEnd(400);
  for (let i = 0; i < 6; i++) {
    const sock = await connect(t, printer);
    socks.push(sock);
    const arrived = once(printer, 'received');
    sock.write(sent);
    await arrived;
  }
  assert.equal(resetCount, 4);
  await Promise.all(socks.slice(2).map((sock) => sock.destroyed || closed(sock))); // the first two stay open
  assert.deepEqual([socks[0].destroyed, socks[1].destroyed], [false, false]);
  assert.equal(printer.pendingBytes, 60 + 60 + 1024);
  printer.stop();
  assert.equal(printer.pendingBytes, 60);
});

test('a recording of a connection that a full printer has reset can be replayed', async (t) => {
  const printer = create({ zplPrinterPaused: true, maxPendingBytes: PRINT.length });
  printer.update();
  const recorder = new Recorder(printer, { redacted: false });
  const sock = await connect(t, printer);
  sock.write(PRINT + PRINT);
  await closed(sock.resume());
  recorder.stop();
  const recording = JSON.parse(JSON.stringify(recorder.recording));
  assert.match(recording.events.find(({ type }) => type === 'error').message, /^The connection from 127/);
  assert.deepEqual((await replay(recording)).mismatch, null);
});
