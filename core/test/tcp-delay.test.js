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

test('a command after a label that does not fit yet is handled after it', async () => {
  for (const [parts, reply] of [
    [['~HS'], true],
    [['~PS'], false],
    [['~H', 'S'], true],
    [['~JA'], false],
  ]) {
    for (const wait of [50, 110]) {
      const { printer, printed, errors, jobs, connect, advance, resume } = create({ tcpDelay: 400 });
      await printer.receive(ABC);
      const sock = connect();
      sock.send(`~JA${XYZ}`);
      await advance(160);
      for (const part of parts) {
        sock.send(part);
        await advance(wait);
      }
      assert.equal(printer.tcp.heldBytes, XYZ.length + parts.join('').length);
      await advance(1000);
      const commands = jobs.filter((job) => !/^job/.test(job));
      assert.deepEqual(commands, ['label 1', '~JA', 'label 2', parts.join('')]);
      assert.deepEqual([sock.isReset, errors, printer.tcp.heldBytes], [false, [], 0]);
      if (reply) assert.equal(/\x02(.*?)\x03\r\n\x02/.exec(sock.received)[1].split(',')[4], '001'); // xyz waits
      await resume();
      assert.deepEqual(printed, parts[0] === '~JA' ? [] : ['xyz']);
    }
  }
});

test('all commands that wait share their room, also those after labels that do not fit yet', async () => {
  const { printer, connect, advance, errors } = create({ tcpDelay: 60000 });
  await printer.receive(ABC);
  const [one, two] = [connect(), connect()];
  one.send(`~JA${XYZ}`); // 3 bytes of commands
  await advance(110);
  two.send('~HS'.repeat(300)); // 900
  await advance(110);
  one.send('~HS'.repeat(40)); // 120
  await advance(110);
  assert.deepEqual([one.isReset, two.isReset, errors], [false, false, []]);
  one.send('~HS');
  assert.deepEqual([one.isReset, two.isReset, errors.length, printer.tcp.heldBytes], [true, false, 1, 0]);

  const other = create({ tcpDelay: 400 });
  await other.printer.receive(ABC);
  const sock = other.connect();
  sock.send(`~JA${XYZ}`);
  await other.advance(160);
  sock.send(XYZ); // no command
  assert.equal(sock.isReset, true);
});

// What a printer has printed and told, for data that arrives in these parts
async function send(parts, configs) {
  const all = { maxPendingBytes: 0, maxWaitingLabels: 1, ...configs };
  const { printer, printed, errors, connect, advance, resume } = create(all);
  const sock = connect();
  for (const [data, wait] of parts) {
    if (data) sock.send(data);
    else sock.close();
    await advance(wait);
  }
  await advance(10000);
  const { current } = printer.commands.prefixes;
  assert.equal(printer.tcp.pendingBytes, 0);
  await resume();
  return { printed, errors, prefixes: Object.values(current).join('') };
}

test('a label in parts is read with the prefixes that count once the label before it is refused', async () => {
  const start = '^XA^CC//FDNO/FS/PQ2/XZ^XA^FO10,10^A0N,24^FDxyz';
  for (const tcpDelay of [0, 50, 400, 5000]) {
    const together = await send([[`${start}^FS^XZ`, 0]], { tcpDelay });
    assert.deepEqual([together.printed, together.prefixes, together.errors.length], [['xyz'], '^~,', 1]);
    for (const wait of [50, 160, 1000]) {
      const apart = [
        [start, wait],
        ['^FS^XZ', wait],
      ];
      assert.deepEqual(await send(apart, { tcpDelay }), together, `${tcpDelay} ms, parts after ${wait} ms`);
      assert.deepEqual(await send([...apart, [null, 0]], { tcpDelay }), together);
    }
  }
});

test('a label in parts is read with the prefixes of a label before it that still waits', async () => {
  const parts = ['^XA^CC//XZ', '/XA/FO10,10/A0N,24/FDxyz', '/FS/X', 'Z'];
  for (const tcpDelay of [0, 50, 400, 5000]) {
    const sent = parts.map((part) => [part, 160]);
    assert.deepEqual(await send(sent, { tcpDelay }), { printed: ['xyz'], errors: [], prefixes: '/~,' });
    assert.deepEqual((await send([...sent, [null, 0]], { tcpDelay })).printed, ['xyz']);
    // The rest comes too late, so it does not belong to the label
    const late = [...sent.slice(0, 2), [null, 0]];
    const { printed, errors } = await send(late, { tcpDelay });
    assert.deepEqual([printed, errors], [[], ['A label without ^XZ at its end is not printed']]);
    late[1] = [parts[1], 3200];
    late[2] = ['/FS/XZ', 0];
    const { errors: lateErrors, printed: nothing } = await send(late, { tcpDelay });
    assert.deepEqual([nothing, lateErrors], [[], errors], `${tcpDelay} ms`);
  }
});

test('a refused label can also leave a prefix that it wanted to change back', async () => {
  const parts = ['~CT+^XA+CT~^FDno^FS^PQ2^XZ', '+CT!', '!CT~'].map((data) => [data, 160]);
  for (const tcpDelay of [0, 400, 5000]) {
    const { prefixes, errors } = await send(parts, { tcpDelay });
    assert.deepEqual([prefixes, errors.length], ['^~,', 1], `${tcpDelay} ms`);
    const label = await send([parts[0], ['+CT', 160], ['!', 160]], { tcpDelay });
    assert.equal(label.prefixes, '^!,', `${tcpDelay} ms`);
  }
});

test('the prefixes that another client changes also count for a label in parts', async () => {
  const { printer, printed, errors, connect, advance, resume } = create({ maxPendingBytes: 0, tcpDelay: 400 });
  const [one, two] = [connect(), connect()];
  one.send('~CC/');
  await advance(110);
  two.send('/XA/FDxyz');
  await advance(160);
  two.send('/FS/XZ');
  await advance(1000);
  assert.deepEqual([printer.status.waiting, errors, printer.pendingBytes], [1, [], '^XA^FDxyz^FS^XZ'.length]);
  await resume();
  assert.deepEqual(printed, ['xyz']);
});

test('a label in parts that waits for a prefix also waits until it fits', async () => {
  const { printer, printed, errors, connect, advance, resume } = create({ tcpDelay: 400, maxPendingBytes: 60 });
  await printer.receive(ABC);
  const sock = connect();
  sock.send(`~JA^XA^CT+^XZ${ABC.slice(0, 20)}`);
  await advance(160);
  sock.send(`${ABC.slice(20)}+JA${XYZ.slice(0, 9)}`);
  await advance(160);
  sock.send(XYZ.slice(9));
  await advance(2000);
  assert.deepEqual([sock.isReset, errors, printer.tcp.heldBytes, printer.status.waiting], [false, [], 0, 1]);
  await resume();
  assert.deepEqual(printed, ['xyz']);
});

test('a change of a prefix at the end of the data counts', async () => {
  for (const tcpDelay of [0, 400]) {
    for (const [change, changed, back] of [
      ['~CT+', '^+,', '+CT~'],
      ['^CC/', '/~,', '/CC^'],
      ['^CD;', '^~;', '^CD,'],
    ]) {
      const { prefixes } = await send([[change, 160]], { tcpDelay });
      assert.equal(prefixes, changed, `${change} after ${tcpDelay} ms`);
      const parts = [change, back].map((data) => [data, 160]);
      assert.equal((await send(parts, { tcpDelay })).prefixes, '^~,');
    }
  }
});
