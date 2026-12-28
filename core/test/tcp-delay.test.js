// What waits because of tcpDelay: its order, when it is due, and what of it counts for a full printer
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ManualClock, Recorder, VirtualPrinter, defaults, replay } = require('..');

const label = (text) => `^XA^FO10,10^A0N,24^FD${text}^FS^XZ`;
const ABC = label('abc');
const XYZ = label('xyz');
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise(setImmediate);
};
const render = async (zpl) => Buffer.from(zpl);

/** A paused printer with a clock that only moves with advance(), and room for one label. */
function create(configs, start = 1000) {
  const clock = new ManualClock(start);
  const limits = { zplPrinterPaused: true, maxPendingBytes: ABC.length, tcpDelay: 200 };
  const printer = new VirtualPrinter({ ...defaults, height: '1', ...limits, ...configs }, { clock, render });
  printer.tcp.server = { listening: true, close() {} };
  const printed = [];
  const errors = [];
  const jobs = []; // what each one has
  printer.on('label', ({ zpl }) => printed.push(/\^FD(.*?)\^FS/.exec(zpl)[1]));
  printer.on('render-error', ({ message }) => errors.push(message));
  printer.on('trace', ({ type, connection, command, label: number }) => {
    if (type === 'job' && connection) jobs.push(`job of ${connection}`);
    if (type === 'command') jobs.push(command);
    if (type === 'queued') jobs.push(`label ${number}`);
  });
  printer.update();
  return {
    printer,
    printed,
    errors,
    jobs,
    advance: (ms) => clock.advance(ms, settle),
    connect() {
      const sock = new EventEmitter();
      Object.assign(sock, { remoteAddress: 'test', remotePort: 1, writable: true, isReset: false, received: '' });
      sock.write = (data, done) => {
        sock.received += data;
        done();
      };
      sock.end = (data, done) => {
        if (data) sock.write(data, done);
        sock.close();
      };
      sock.close = () => {
        Object.assign(sock, { writable: false, destroyed: true });
        sock.emit('close');
      };
      sock.destroy = sock.close;
      sock.resetAndDestroy = () => {
        sock.isReset = true;
        sock.close();
      };
      sock.send = (data) => sock.emit('data', Buffer.from(data));
      printer.tcp.accept(sock);
      return sock;
    },
    async resume() {
      printer.configs.zplPrinterPaused = false;
      printer.update();
      await settle();
    },
  };
}

test('a cancel of another client also counts for a label that did not fit before', async () => {
  for (const tcpDelay of [0, 20, 200, 5000]) {
    const { printer, printed, errors, jobs, advance, connect, resume } = create({ tcpDelay });
    await printer.receive(ABC);
    const [one, two] = [connect(), connect()];
    one.send(`~JA${XYZ}`);
    await advance(150);
    two.send('~JA');
    await advance(tcpDelay + 500);
    const order = ['label 1', 'job of 1', '~JA', 'job of 1', 'label 2', 'job of 2', '~JA'];
    assert.deepEqual([jobs, printer.status.waiting, errors], [order, 0, []], `${tcpDelay} ms`);
    await resume();
    assert.deepEqual(printed, []);
  }
});

test('data that does not fit yet is cut into jobs by silence, and is due as early as without a limit', async () => {
  const run = async (maxPendingBytes, parts, end = () => {}) => {
    const { printer, printed, errors, connect, advance, resume } = create({ maxPendingBytes });
    const queued = [];
    printer.on('trace', ({ type }) => type === 'queued' && queued.push(printer.clock.now()));
    await printer.receive(ABC);
    const sock = connect();
    for (const part of parts) {
      sock.send(part);
      await advance(50);
    }
    end(sock);
    await advance(5000);
    assert.deepEqual([errors, printer.tcp.heldBytes], [[], 0]);
    await resume();
    return [queued, printed];
  };
  for (const parts of [[`~JA${XYZ}`], ['~JA', XYZ], ['~J', `A${XYZ.slice(0, 9)}`, XYZ.slice(9, 20), XYZ.slice(20)]]) {
    const result = await run(0, parts);
    assert.deepEqual(result[1], ['xyz']);
    assert.deepEqual(await run(ABC.length, parts), result);
    assert.deepEqual(await run(ABC.length, parts, (sock) => sock.close()), result);
  }
});

test('commands around data that does not fit yet are handled in order, however many they are', async () => {
  const filled = (text, length) => label(text).replace('^XZ', `^FX${'.'.repeat(length)}^XZ`);
  const { printer, connect, advance, errors, jobs } = create({ maxPendingBytes: 4000 });
  await printer.receive(filled('abc', 3900));
  const sock = connect();
  sock.send(`~JA${filled('xyz', 2000)}`);
  await advance(110);
  sock.send('~HS');
  await advance(110);
  sock.send(`~JA${'~PP'.repeat(500)}~HS`); // more than the room that commands have
  await advance(1000);
  assert.deepEqual([printer.status, errors], [{ waiting: 0, heldBy: ['zplPrinterPaused'] }, []]);
  const commands = jobs.filter((job) => !/^job|~PP/.test(job));
  assert.deepEqual(commands, ['label 1', '~JA', 'label 2', '~HS', '~JA', '~HS']);
});

test('labels that have fitted are printed when the connection is reset for a later one', async () => {
  const { printer, errors, connect, advance, resume, printed } = create({ maxPendingBytes: 2 * ABC.length });
  await printer.receive(ABC);
  const sock = connect();
  sock.send(XYZ);
  await advance(20);
  sock.send(XYZ);
  await advance(1000);
  assert.deepEqual([sock.isReset, errors.length, printer.tcp.heldBytes], [true, 1, 0]);
  await resume();
  assert.deepEqual(printed, ['abc', 'xyz']);
});

test('a job is handled once when it is due, whatever the time is', async () => {
  for (const start of [100, 100.001, 100.002, 1766966400000.123]) {
    for (const tcpDelay of ['200', 0.1, 33.3]) {
      const clock = new ManualClock(start);
      const { tcp } = new VirtualPrinter({ ...defaults, tcpDelay }, { clock });
      const handled = [];
      for (const name of ['one', 'two'])
        tcp.jobs.push({ arrived: start, connection: {}, handle: () => handled.push(name) });
      tcp.handleJobs();
      let steps = 0;
      await clock.advance(201, () => assert.ok(++steps <= 10, `stuck at ${clock.now()}`));
      assert.deepEqual([handled, clock.timers.size], [['one', 'two'], 0]);
    }
  }
});

test('another delay also counts for what waits already', async () => {
  const { printer, connect, advance } = create({ tcpDelay: 60000 }, 100.001);
  const sock = connect();
  sock.send('~HI');
  await advance(150);
  printer.configs.tcpDelay = 300.001;
  printer.update();
  await advance(250);
  assert.equal(sock.received, '');
  await advance(1);
  assert.match(sock.received, /^\x02ZPL-EMULATOR/);
});

test('a recording with a delayed query can be replayed, also when it ends before the answer', async () => {
  for (const offset of [0, 0.001, 0.002, 0.7]) {
    for (const duration of [150, 1000]) {
      const { printer, connect, advance } = create();
      const recorder = new Recorder(printer, { redacted: false });
      await advance(offset);
      connect().send('~HS');
      await advance(duration);
      recorder.stop();
      const recording = JSON.parse(JSON.stringify(recorder.recording));
      const replies = recording.events.filter(({ type }) => type === 'reply').length;
      assert.equal(replies, duration === 1000 ? 1 : 0);
      assert.equal((await replay(recording, { render })).mismatch, null);
    }
  }
});

const bufferFull = async ({ printer }) => {
  let reply = '';
  await printer.receive('~HS', (response) => (reply += response));
  return reply.split(',')[5];
};

test('a printer is full exactly when no label fits', async () => {
  const printing = create();
  const { printer, connect, advance } = printing;
  const sock = connect();
  sock.send('~HS'.repeat(10));
  await advance(110);
  assert.deepEqual([printer.pendingBytes, printer.status.full, await bufferFull(printing)], [30, undefined, '0']);
  assert.equal(await printer.receive(ABC), 0);
  assert.deepEqual([printer.status.full, await bufferFull(printing)], [true, '1']);
  assert.equal(await printer.receive(ABC), 1);
  await printer.receive('~JA');
  assert.deepEqual([printer.status.full, await bufferFull(printing)], [undefined, '0']);
  await advance(1000);
  assert.equal(sock.received.split('\x02').length, 31);
});

test('copies, a label without its end, and commands beyond their own room make a printer full', async () => {
  const copies = create({ maxWaitingLabels: 1, maxPendingBytes: 0 });
  await copies.printer.receive(ABC);
  assert.deepEqual([copies.printer.status.full, await bufferFull(copies)], [true, '1']);

  const incomplete = create();
  incomplete.connect().send(ABC.slice(0, -3));
  assert.equal(incomplete.printer.status.full, undefined);
  const other = create({ maxPendingBytes: ABC.length - 3 });
  other.connect().send(ABC.slice(0, -3));
  assert.equal(other.printer.status.full, true);

  const commands = create({ maxPendingBytes: 1100, tcpDelay: 60000 });
  const sock = commands.connect();
  for (const [count, full] of [
    [341, undefined], // 1023 bytes
    [341, undefined], // 1022 of these 2046 take room from labels
    [26, true], // 1100
  ]) {
    sock.send('~HS'.repeat(count));
    await commands.advance(110);
    assert.equal(commands.printer.status.full, full);
  }
});
