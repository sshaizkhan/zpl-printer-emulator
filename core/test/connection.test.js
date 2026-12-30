// Connection faults: slow replies, no replies and dropped connections
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const net = require('node:net');
const path = require('node:path');
const { ManualClock, VirtualPrinter, defaults } = require('..');

const label = (text) => `^XA^FO50,50^A0N,50,50^FD${text}^FS^XZ`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startPrinter(t, configs) {
  // Port 0 is any free port
  const printer = new VirtualPrinter({ ...defaults, host: '127.0.0.1', port: '0', ...configs });
  printer.printed = [];
  printer.errors = [];
  printer.on('label', ({ zpl }) => printer.printed.push(/\^FD(.*)\^FS/.exec(zpl)[1]));
  printer.on('render-error', ({ message }) => printer.errors.push(message));
  t.after(() => printer.stop());
  assert.equal(await printer.start(), null);
  return printer;
}

// error is the code of the error that closed the connection
async function connect(printer) {
  const sock = net.connect(printer.server.address().port, '127.0.0.1');
  sock.reply = '';
  sock.on('data', (data) => (sock.reply += data));
  sock.on('error', ({ code }) => (sock.error = code));
  await new Promise((resolve) => sock.once('connect', resolve));
  return sock;
}

async function until(condition) {
  for (const end = Date.now() + 5000; !condition(); await wait(10)) assert.ok(Date.now() < end, `${condition}`);
}

const change = (printer, configs) => {
  Object.assign(printer.configs, configs);
  printer.update();
};

test('a job can arrive in pieces, and its status query is answered', async (t) => {
  const printer = await startPrinter(t);
  await printer.receive(label('first')); // loads the renderer, so that a label takes no time after that
  printer.printed = [];
  const steps = [];
  printer.on('trace', ({ type, connection }) => {
    if (type === 'command' || type === 'printed' || (type === 'job' && connection)) steps.push(type);
  });
  const sock = await connect(printer);
  for (const part of [label('1').slice(0, 20), label('1').slice(20), '~HS']) {
    sock.write(part);
    await wait(20);
  }
  await until(() => printer.printed.length && sock.reply.split('\x03').length === 4);
  await wait(50);
  assert.match(sock.reply, /^\x02030,[^\x03]*(\x03\r\n\x02[^\x03]*){2}\x03\r\n$/);
  assert.deepEqual([printer.printed, printer.errors], [['1'], []]);
  // On a slow computer, the query can arrive after the silence that ends a job. See tcp-delay.test.js for both
  const isOneJob = steps.filter((type) => type === 'job').length === 1;
  assert.deepEqual(steps, isOneJob ? ['job', 'command', 'printed'] : ['job', 'printed', 'job', 'command']);
});

test('a delay holds back replies and labels, and keeps their order between connections', async (t) => {
  const printer = await startPrinter(t, { tcpDelay: '600' }); // text, as from an environment variable
  await printer.receive(label('first')); // loads the renderer, which can take longer than the delay
  printer.printed = [];
  const handled = [];
  printer.on('command', ({ command }) => handled.push(command));
  const [one, two] = [await connect(printer), await connect(printer)];
  const delays = [one, two].map(async (sock) => {
    await once(sock, 'sent');
    const sent = performance.now();
    await once(sock, 'data');
    return performance.now() - sent;
  });
  one.write(`~HI${label('1')}`);
  one.emit('sent');
  await wait(200);
  two.write(`~HQSN${label('2')}`);
  two.emit('sent');
  await wait(200);
  one.write(`~HM${label('3')}`);

  await printer.receive(label('HTTP')); // does not wait
  for (const delay of await Promise.all(delays)) assert.ok(delay >= 590, `${delay} ms`); // timers can be a bit early
  await until(() => printer.printed.length === 4);
  assert.deepEqual(printer.printed, ['HTTP', '1', '2', '3']);
  assert.deepEqual(handled, ['~HI', '~HQSN', '~HM']);
  await until(() => /^\x02ZPL-EMULATOR[^\x03]*\x03\s*\x02[^\x03]*\x03/.test(one.reply)); // ~HI, then ~HM
});

test('delayed data is handled at once when the delay is switched off', async (t) => {
  const printer = await startPrinter(t, { tcpDelay: 60000 });
  const sock = await connect(printer);
  sock.write(`~HI${label('1')}`);
  await until(() => printer.tcp.intake.schedule.items.length);
  sock.write(label('2'));
  await until(() => printer.tcp.intake.schedule.items.length === 2);
  change(printer, { tcpDelay: 0 });
  await until(() => sock.reply && printer.printed.length === 2);
  assert.deepEqual(printer.printed, ['1', '2']);
});

test('a client that leaves during a delay still gets its label printed', async (t) => {
  const printer = await startPrinter(t, { tcpDelay: 300 });
  const sock = await connect(printer);
  sock.write(`~HI${label('1')}`);
  await until(() => printer.tcp.intake.schedule.items.length);
  sock.destroy();
  await until(() => printer.printed.length);
  assert.deepEqual(printer.printed, ['1']);
});

test('a printer that is switched off forgets delayed data', async (t) => {
  const printer = await startPrinter(t, { tcpDelay: 200 });
  const sock = await connect(printer);
  sock.write(label('1'));
  await until(() => printer.tcp.intake.schedule.items.length);
  printer.stop();
  await printer.start();
  change(printer, { tcpDelay: 0 });
  await wait(300);
  assert.deepEqual(printer.printed, []);
});

test('a delay does not keep the process alive', () => {
  const script = `
    const { VirtualPrinter, defaults } = require(${JSON.stringify(path.join(__dirname, '..'))});
    const net = require('node:net');
    const printer = new VirtualPrinter({ ...defaults, host: '127.0.0.1', port: '0', tcpDelay: 60000 });
    printer.start().then(() => {
      const sock = net.connect(printer.server.address().port, '127.0.0.1', () => sock.write('~HI'));
      const timer = setInterval(() => {
        if (!printer.tcp.intake.schedule.items.length) return;
        clearInterval(timer);
        sock.destroy();
        printer.server.close(); // without stop(), which clears the timer
      }, 10);
    });`;
  assert.equal(spawnSync(process.execPath, ['-e', script], { timeout: 10000 }).status, 0);
});

// Timers that only run when tick() moves the clock. Those of Node.js 18 are not finished.
function holdTimers(t) {
  const timers = new Map();
  let [now, lastId] = [0, 0];
  const set = t.mock.method(
    globalThis,
    'setTimeout',
    (run, ms) => timers.set(++lastId, { run, at: now + ms }) && lastId
  );
  const clear = t.mock.method(globalThis, 'clearTimeout', (id) => timers.delete(id));
  return {
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const [id, next] = [...timers].sort(([, one], [, two]) => one.at - two.at)[0] ?? [];
        if (!next || next.at > end) break;
        timers.delete(id);
        now = next.at;
        next.run();
      }
      now = end;
    },
    release() {
      set.mock.restore();
      clear.mock.restore();
    },
  };
}

// Sends the parts with pauses that last as long as the clock says, and returns what is printed
async function sendSlowly(t, printer, sock, parts, pause) {
  const timers = holdTimers(t);
  for (const [i, part] of parts.entries()) {
    const received = once(printer, 'received');
    sock.write(part);
    await received;
    if (i < parts.length - 1) timers.tick(pause);
  }
  const printed = [printer.printed.slice()];
  const label = once(printer, 'label');
  timers.tick(100);
  await label;
  timers.release();
  return [...printed, printer.printed];
}

test('a label can be cut anywhere, with a pause that is shorter than 3 seconds', { timeout: 20000 }, async (t) => {
  const zpl = Buffer.from(label('Käse'));
  const printer = await startPrinter(t);
  const sock = await connect(printer);
  const cuts = [1, 2, 3, zpl.indexOf('ä') + 1, zpl.length - 3, zpl.length - 2, zpl.length - 1];
  for (const cut of cuts) {
    printer.printed = [];
    const printed = await sendSlowly(t, printer, sock, [zpl.subarray(0, cut), zpl.subarray(cut)], 2900);
    assert.deepEqual(printed, [[], ['Käse']], `cut after ${cut} bytes`);
  }
  assert.deepEqual(printer.errors, []);
});

test('what is complete is printed at once, and the rest waits for its end', async (t) => {
  const printer = await startPrinter(t, { keepTcpSocket: false });
  for (const cut of [1, 2, 20]) {
    const sock = await connect(printer);
    printer.printed = [];
    const parts = [label('1') + label('2') + label('3').slice(0, cut), label('3').slice(cut)];
    const first = new Promise((resolve) => {
      printer.on('label', () => printer.printed.length === 2 && resolve());
    });
    sock.write(parts[0]);
    await first;
    assert.deepEqual(printer.printed, ['1', '2']);
    sock.write(parts[1]);
    await once(sock, 'close'); // only after the last label
    assert.deepEqual(printer.printed, ['1', '2', '3']);
  }
  assert.deepEqual(printer.errors, []);
});

test('commands with other prefixes and queries can be cut too', { timeout: 20000 }, async (t) => {
  const printer = await startPrinter(t);
  const sock = await connect(printer);
  const reply = async (parts) => {
    const timers = holdTimers(t);
    sock.reply = '';
    for (const part of parts) {
      const received = once(printer, 'received');
      sock.write(part);
      await received;
      timers.tick(200);
    }
    timers.release();
    await until(() => sock.reply);
    return sock.reply;
  };
  for (const parts of [['~', 'HS'], ['~H', 'S'], ['~HS']]) assert.match(await reply(parts), /^\x02030,/);
  assert.match(await reply(['~HQ', 'SN']), /^\x02SERIAL NUMBER/);

  await printer.receive('^XA^CC/^XZ');
  const zpl = label('1').replaceAll('^', '/');
  for (const cut of [1, 2]) {
    printer.printed = [];
    const [, printed] = await sendSlowly(t, printer, sock, [zpl.slice(0, cut), zpl.slice(cut)], 2900);
    assert.equal(printed.length, 1);
  }
  assert.deepEqual(printer.errors, []);
});

test('a part of a command that never goes on does not reach another connection', async (t) => {
  const printer = await startPrinter(t);
  const [one, two] = [await connect(printer), await connect(printer)];
  one.write(`${label('1')}^X`);
  await until(() => printer.printed.length === 1);
  one.destroy();
  two.write(label('2'));
  await until(() => printer.printed.length === 2);
  assert.deepEqual(printer.printed, ['1', '2']);

  const three = await connect(printer);
  three.write('^X');
  await once(printer, 'received');
  printer.stop();
  await printer.start();
  (await connect(printer)).write(label('3'));
  await until(() => printer.printed.length === 3);
  assert.deepEqual(printer.errors, []);
});

test('without replies, labels are printed and the connection stays open', async (t) => {
  const printer = await startPrinter(t, { tcpNoReply: 'true' });
  const [sock, post] = [await connect(printer), await connect(printer)];
  sock.write(`~HI${label('1')}`);
  await until(() => printer.printed.length === 1);
  post.write(`POST / HTTP/1.1\r\nHost: x\r\n\r\n${label('2')}`);
  await until(() => printer.printed.length === 2);
  await wait(50);
  assert.deepEqual([sock.reply, post.reply, printer.tcp.sockets.size], ['', '', 2]);

  let reply = '';
  await printer.receive('~HI', (data) => (reply += data));
  assert.match(reply, /ZPL-EMULATOR/);

  change(printer, { tcpNoReply: false });
  sock.write('~HQSN');
  await until(() => sock.reply);
  assert.match(sock.reply, /^\x02SERIAL NUMBER/); // the reply to ~HI is lost
});

test('a dropped connection prints only the labels that were complete', async (t) => {
  const printer = await startPrinter(t, { tcpDropAfter: 2 * label('1').length - 3 });
  const dropped = [];
  printer.on('dropped', ({ bytes }) => dropped.push(bytes));
  const sock = await connect(printer);
  sock.write(label('1') + label('2') + label('3'));
  await until(() => sock.destroyed && printer.printed.length);
  assert.equal(sock.error, 'ECONNRESET');
  assert.deepEqual(printer.printed, ['1']);
  assert.deepEqual(printer.errors, ['A label without ^XZ at its end is not printed']);
  assert.deepEqual(dropped, [printer.configs.tcpDropAfter]);
});

test('the bytes of a connection are counted over all its jobs', async (t) => {
  const size = label('1').length;
  const printer = await startPrinter(t, { tcpDropAfter: 2 * size });
  const [one, two] = [await connect(printer), await connect(printer)];
  one.write(label('1'));
  two.write(label('2'));
  await until(() => printer.printed.length === 2);
  assert.ok(!one.destroyed && !two.destroyed);
  one.write(label('3')); // the last byte arrives, so it is printed
  await until(() => one.destroyed && printer.printed.length === 3);
  assert.equal(printer.printed[2], '3');
  assert.ok(!two.destroyed);

  // A lower limit than what has arrived already
  change(printer, { tcpDropAfter: size - 10 });
  two.write(label('4'));
  await until(() => two.destroyed);
  await wait(200);
  assert.equal(printer.printed.length, 3);
});

test('an open connection counts from when dropping is switched on', async (t) => {
  const printer = await startPrinter(t);
  const sock = await connect(printer);
  sock.write(label('1'));
  await until(() => printer.printed.length === 1);
  change(printer, { tcpDropAfter: label('2').length + 1 });
  sock.write(label('2'));
  await until(() => printer.printed.length === 2);
  assert.ok(!sock.destroyed);
  sock.write('~');
  await until(() => sock.destroyed);
});

test('a dropped connection is closed at once, also when printing is delayed', async (t) => {
  const printer = await startPrinter(t, { tcpDelay: 400, tcpDropAfter: label('1').length });
  const sock = await connect(printer);
  sock.write(label('1'));
  await until(() => sock.destroyed);
  assert.deepEqual(printer.printed, []);
  await until(() => printer.printed.length);
});

test('a client that never falls silent gets its labels and replies', async (t) => {
  const printer = await startPrinter(t);
  await printer.receive(label('first'));
  printer.printed = [];
  const sock = await connect(printer);
  for (let i = 0; i < 40 && !(printer.printed.length && sock.reply); i++) {
    sock.write(`${label(i)}~HI`);
    await wait(40);
  }
  assert.ok(printer.printed.length > 0);
  assert.match(sock.reply, /ZPL-EMULATOR/);
  sock.destroy();
});

test('a job in Base64 is only read once it is complete, however long it takes', async () => {
  // Without a socket, so that a slow computer makes no pause that ends the job
  const clock = new ManualClock();
  const printer = new VirtualPrinter({ ...defaults }, { clock });
  const printed = [];
  const errors = [];
  printer.on('label', ({ zpl }) => printed.push(/\^FD(.*)\^FS/.exec(zpl)[1]));
  printer.on('render-error', ({ message }) => errors.push(message));
  const sock = Object.assign(new EventEmitter(), { write: () => true, end() {}, destroy() {} });
  printer.tcp.accept(sock);
  // A plain job on the same connection must not make the next one look like plain ZPL too.
  sock.emit('data', Buffer.from('~HI'));
  await clock.advance(100);
  const slow = 'slow '.repeat(20).trim();
  const text = Buffer.from(label(slow)).toString('base64');
  for (let i = 0; i < text.length; i += 4) {
    sock.emit('data', Buffer.from(text.slice(i, i + 4)));
    await clock.advance(40);
  }
  assert.deepEqual(printed, []);
  await clock.advance(100);
  await until(() => printed.length);
  assert.deepEqual([printed, errors], [[slow], []]);
});

test('a Set-Get-Do command can arrive in pieces after a command with parameters', async (t) => {
  const printer = await startPrinter(t);
  for (const before of ['^XZ', '~SD15', '^CD,', '^MMP']) {
    const sock = await connect(printer);
    sock.write(`${before}! U1 get`);
    await wait(200);
    sock.write('var "device.languages"\r\n');
    await until(() => sock.reply);
    assert.match(sock.reply, /zpl/, before);
    sock.destroy();
  }
});

test('an HTTP POST with a label that a full printer refuses is answered with 507', async (t) => {
  const printer = await startPrinter(t, { zplPaperOut: true, maxWaitingLabels: 1 });
  const answers = [];
  for (const text of ['1', '2']) {
    const sock = await connect(printer);
    const body = label(text);
    sock.write(`POST / HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
    await once(sock, 'close');
    answers.push(sock.reply);
  }
  assert.match(answers[0], /^HTTP\/1\.1 200 .*"success":true/s);
  assert.match(answers[1], /^HTTP\/1\.1 507 .*"success":false.*has refused 1 label".*"refused":1/s);
});
