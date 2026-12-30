// What waits because of tcpDelay: its order, when it is due, and what of it counts for a full printer
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PNG } = require('pngjs');
const { ManualClock, Recorder, VirtualPrinter, defaults, findRecordingProblem, replay } = require('..');
const { Schedule } = require('../schedule');

const label = (text) => `^XA^FO10,10^A0N,24^FD${text}^FS^XZ`;
const ABC = label('abc');
const XYZ = label('xyz');
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise(setImmediate);
};
const render = async (zpl) => Buffer.from(zpl);
const drawDot = async () => PNG.sync.write(new PNG({ width: 1, height: 1 })); // ^IS reads what is drawn

/** A paused printer with a clock that only moves with advance(), and room for one label. */
function create(configs, start = 1000, draw = render) {
  const clock = new ManualClock(start);
  const limits = { zplPrinterPaused: true, maxPendingBytes: ABC.length, tcpDelay: 200 };
  const printer = new VirtualPrinter({ ...defaults, height: '1', ...limits, ...configs }, { clock, render: draw });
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

test('a busy connection passes a complete label and query while the next field is still arriving', async () => {
  for (const early of [true, false]) {
    const { printer, connect, advance, resume, printed } = create({ tcpDelay: 0, maxPendingBytes: 0 });
    const sock = connect();
    sock.send(`${ABC}~HI^XA^FO10,10^A0N,24^FD`);
    // The same period arrives just before or just after the half second.
    const pieces = Array(25).fill('A');
    pieces[early ? 11 : 12] = early ? 'A.' : '.A';
    for (const [i, piece] of pieces.entries()) {
      await advance(40);
      if (i === 12) assert.deepEqual([printer.status.waiting, sock.received], [0, '']);
      sock.send(piece);
      if (i === 12) {
        assert.equal(printer.status.waiting, 1);
        assert.match(sock.received, /ZPL-EMULATOR/);
      }
    }
    sock.send('^FS^XZ');
    await advance(100);
    assert.equal(sock.received.split('ZPL-EMULATOR').length, 2);
    await resume();
    assert.deepEqual(printed, ['abc', 'AAAAAAAAAAAA.AAAAAAAAAAAAA']);
  }
});

test('a busy stream stays plain ZPL across flushes even when the prefix is a slash', async () => {
  const { printer, connect, advance } = create({ tcpDelay: 0, maxPendingBytes: 0 });
  const sock = connect();
  sock.send('^CC/');
  for (let i = 1; i <= 27; i++) {
    await advance(40);
    sock.send('/XA/FDabc/FS/XZ');
    if (i === 13 || i === 27) assert.equal(printer.status.waiting, i);
  }
});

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
    assert.deepEqual([errors, printer.pendingBytes], [[], XYZ.length]);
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
  assert.deepEqual([sock.isReset, errors.length, printer.pendingBytes], [true, 1, 2 * ABC.length]);
  await resume();
  assert.deepEqual(printed, ['abc', 'xyz']);
});

test('a job is handled once when it is due, whatever the time is', async () => {
  for (const start of [100, 100.001, 100.002, 1766966400000.123]) {
    for (const tcpDelay of ['200', 0.1, 33.3]) {
      const clock = new ManualClock(start);
      const handled = [];
      const getDelay = () => Number(tcpDelay);
      const schedule = new Schedule({ clock, getDelay, handle: ({ name }) => handled.push(name) });
      for (const name of ['one', 'two']) schedule.add({ name });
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
      await advance(1000);
      const commands = jobs.filter((job) => !/^job/.test(job));
      assert.deepEqual(commands, ['label 1', '~JA', 'label 2', parts.join('')]);
      const left = parts[0] === '~JA' || parts[0] === '~PS' ? 0 : XYZ.length;
      assert.deepEqual([sock.isReset, errors, printer.pendingBytes], [false, [], left]);
      if (reply) assert.equal(/\x02(.*?)\x03\r\n\x02/.exec(sock.received)[1].split(',')[4], '001'); // xyz waits
      await resume();
      assert.deepEqual(printed, parts[0] === '~JA' ? [] : ['xyz']);
    }
  }
});

test('a command right after a label that replaces another one does not take its room', async () => {
  for (const tcpDelay of [0, 400]) {
    for (const [command, reply] of [
      ['~HS', '001'],
      ['~PS', null],
    ]) {
      for (const wait of [null, 0, 45, 99, 101, 160]) {
        const { printer, printed, errors, connect, advance, resume } = create({ tcpDelay });
        await printer.receive(ABC);
        const sock = connect();
        sock.send(wait === null ? `~JA${XYZ}${command}` : `~JA${XYZ}`);
        await advance(wait ?? 0);
        if (wait !== null) sock.send(command);
        await advance(1000);
        const name = `${command} after ${wait} ms, delay ${tcpDelay}`;
        assert.deepEqual([sock.isReset, errors], [false, []], name);
        if (reply) assert.equal(/\x02(.*?)\x03\r\n\x02/.exec(sock.received)?.[1].split(',')[4], reply, name);
        await resume();
        assert.deepEqual([printed, printer.pendingBytes], [['xyz'], 0], name);
      }
    }
  }
});

test('what looks like a command within a label takes room like the label', async () => {
  const { printer, connect, advance, errors } = create({ tcpDelay: 400, maxPendingBytes: 40 });
  const sock = connect();
  sock.send(`${label('~HS~HS~HS')}~HS`); // 36 and 3 bytes
  await advance(110);
  assert.equal(printer.status.full, undefined);
  sock.send(label('~HS~HS~HS')); // the first one is still there
  await advance(1000);
  assert.deepEqual([sock.isReset, errors.length, printer.status.waiting], [true, 1, 1]);
});

test('queries that wait behind a change of a prefix take no room from labels', async () => {
  for (const [first, polls, next] of [
    ['^XA^CC//XZ', '~HS', '/XA/FO10,10/A0N,24/FDabc/FS/XZ'],
    ['^XA^CT+^XZ', '+HS', ABC],
    ['^XA^CC//FDno/FS/PQ2/XZ', '~HS', ABC], // refused, so the prefix stays
  ]) {
    const { printer, connect, advance } = create({ tcpDelay: 600, maxWaitingLabels: 1 });
    const sock = connect();
    sock.send(first);
    await advance(300);
    sock.send(polls.repeat((ABC.length - first.length) / 3));
    await advance(515); // the first one is handled, and the queries are not due yet
    assert.ok(printer.pendingBytes > 0 && sock.received === '');
    assert.equal(printer.status.full, undefined);
    assert.equal(await printer.receive(next), 0);
    assert.equal(printer.status.waiting, 1);
    await advance(1000);
    assert.equal(sock.isReset, false);
    assert.notEqual(sock.received, '');
  }
});

test('data keeps its order when a command changes the settings, and is lost when it stops the printer', async () => {
  for (const stops of [false, true]) {
    const { printer, connect, advance } = create({ tcpDelay: 200, maxPendingBytes: 0 });
    printer.on('command', ({ command }) => {
      if (command !== '~JA') return;
      printer.configs.tcpDelay = 0;
      if (stops) printer.stop();
      else printer.update();
    });
    const sock = connect();
    sock.send('^XA^CC/^XZ/XA/CC^/XZ~JA^XA^CC+^XZ+XA+FDone+FS');
    await advance(110);
    sock.send('+XZ+XA+FDtwo+FS+XZ');
    await advance(5000);
    const labels = printer.waitingLabels.map(({ parts }) => /FD(\w+)/.exec(parts.join(''))[1]);
    assert.deepEqual([labels, printer.tcp.intake.bytes], [stops ? [] : ['one', 'two'], 0]);
  }
});

test('silence decides whether a query after a label is a job of its own', async () => {
  for (const [wait, order] of [
    [20, ['job of 1', 'label 1', '~HS', 'printed']],
    [99, ['job of 1', 'label 1', '~HS', 'printed']],
    [101, ['job of 1', 'label 1', 'printed', 'job of 1', '~HS']],
  ]) {
    const { printer, connect, advance, jobs } = create({ tcpDelay: 0, zplPrinterPaused: false });
    printer.on('label', () => jobs.push('printed'));
    const sock = connect();
    sock.send(ABC.slice(0, 20));
    await advance(20);
    sock.send(ABC.slice(20));
    await advance(wait);
    sock.send('~HS');
    await advance(500);
    assert.deepEqual(jobs, order, `${wait} ms`);
    assert.match(sock.received, /^\x02030,/);
  }
});

test('a connection that closes after its job is answered for all that it has sent until then', async () => {
  const { connect, advance } = create({ tcpDelay: 400, keepTcpSocket: false });
  const sock = connect();
  sock.send('~HI');
  await advance(160);
  sock.send('~HQSN');
  await advance(345);
  assert.deepEqual([sock.destroyed, sock.received.split('\x03').length], [undefined, 2]);
  await advance(1000);
  assert.deepEqual([sock.destroyed, sock.received.split('\x03').length], [true, 3]);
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
  assert.deepEqual([one.isReset, two.isReset, errors.length], [true, false, 1]);

  const other = create({ tcpDelay: 400 });
  await other.printer.receive(ABC);
  const sock = other.connect();
  sock.send(`~JA${XYZ}`);
  await other.advance(160);
  sock.send(XYZ); // no command
  await other.advance(1000);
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
  assert.equal(printer.tcp.intake.bytes, 0);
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
  const { printer, printed, errors, connect, advance, resume } = create({ tcpDelay: 400, maxPendingBytes: 70 });
  await printer.receive(ABC);
  const sock = connect();
  sock.send(`~JA^XA^CT+^XZ${ABC.slice(0, 20)}`);
  await advance(160);
  sock.send(`${ABC.slice(20)}+JA${XYZ.slice(0, 9)}`);
  await advance(160);
  sock.send(XYZ.slice(9));
  await advance(2000);
  assert.deepEqual([sock.isReset, errors, printer.pendingBytes, printer.status.waiting], [false, [], XYZ.length, 1]);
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

const change = (printer, configs) => {
  Object.assign(printer.configs, configs);
  printer.update();
};

test('dropping counts from when it is switched on, also for a connection that was idle meanwhile', async () => {
  const off = {
    settings: (printer) => change(printer, { tcpDropAfter: 0 }),
    scenario: (printer) => printer.runScenario({ version: 1, steps: [{ after: 0, set: { tcpDropAfter: 0 } }] }),
  };
  for (const switchOff of [off.settings, off.scenario, null]) {
    const { printer, connect, advance } = create({ tcpDropAfter: 31, tcpDelay: 0, maxPendingBytes: 0 });
    const [one, two] = [connect(), connect()];
    one.send(ABC);
    await advance(110);
    if (switchOff) switchOff(printer);
    await advance(1);
    change(printer, { tcpDropAfter: 31, tcpNoReply: true }); // the other setting changes nothing
    one.send(XYZ);
    two.send(XYZ);
    assert.deepEqual([one.isReset, two.isReset], [!switchOff, false]);
    if (!switchOff) continue;
    await advance(110);
    assert.equal(printer.status.waiting, 3);
    one.send('~');
    assert.deepEqual([one.isReset, two.isReset], [true, false]);
  }
});

test('a recording knows what open connections have sent before it, for the drop', async () => {
  const { printer, connect, advance } = create({ tcpDropAfter: 31, tcpDelay: 0, maxPendingBytes: 0 });
  const [one, two, unused] = [connect(), connect(), connect()];
  one.send(ABC);
  two.send('~HS'.repeat(5));
  await advance(110);
  const recorder = new Recorder(printer, { redacted: false });
  one.send(XYZ); // drops after one byte
  two.send('~HS'.repeat(5)); // one byte is left
  unused.send(XYZ);
  const later = connect();
  later.send(XYZ);
  await advance(500);
  two.send('~');
  await advance(500);
  recorder.stop();
  assert.deepEqual(
    [one, two, unused, later].map(({ isReset }) => isReset),
    [true, true, false, false]
  );
  const recording = JSON.parse(JSON.stringify(recorder.recording));
  assert.deepEqual(recording.connections, [
    { connection: 1, counted: 30, isKept: true },
    { connection: 2, counted: 15, isKept: true },
    { connection: 3, counted: 0, isKept: true },
  ]);
  assert.equal(findRecordingProblem(recording), null);
  assert.equal((await replay(recording, { render })).mismatch, null);

  const { connections, ...older } = recording;
  assert.equal(findRecordingProblem(older), null);
  assert.equal((await replay(older, { render })).mismatch.type, 'dropped');
  const other = { ...recording, connections: [connections[0], { ...connections[1], counted: 14 }, connections[2]] };
  assert.equal((await replay(other, { render })).mismatch.type, 'dropped');
  for (const damaged of [{}, [1], [{ connection: 1, counted: 'x' }]]) {
    assert.match(findRecordingProblem({ ...recording, connections: damaged }), /damaged/);
  }
});

test('a replay starts with the connections that were open, also when the settings change before they send', async () => {
  const off = { tcpDropAfter: 0 };
  const on = { tcpDropAfter: 31 };
  for (const [changes, isReset] of [
    [[off, on], false],
    [[off], false],
    [[off, { ...on, keepTcpSocket: false }], false],
    [[{ tcpDropAfter: 32 }], true], // it keeps what it has counted
    [[], true],
  ]) {
    const { printer, connect, advance } = create({ ...on, tcpDelay: 0, maxPendingBytes: 0 });
    const [one, two] = [connect(), connect()];
    one.send(ABC);
    two.send('~HS'.repeat(5));
    await advance(110);
    const recorder = new Recorder(printer, { redacted: false });
    two.send('~HS');
    await advance(110);
    for (const configs of changes) {
      change(printer, configs);
      await advance(50);
    }
    const name = JSON.stringify(changes);
    one.send('~HI'.repeat(10));
    await advance(300);
    assert.deepEqual([one.isReset, two.isReset, !!one.destroyed], [isReset, false, isReset], name);
    one.send('~HI');
    two.send('~HI');
    await advance(300);
    recorder.stop();
    const recording = JSON.parse(JSON.stringify(recorder.recording));
    assert.equal((await replay(recording, { render })).mismatch, null, name);
    const events = recording.events.filter(({ type }) => type !== 'dropped');
    if (isReset) assert.equal((await replay({ ...recording, events: renumber(events) }, { render })).match, false);
  }
});

const renumber = (events) => events.map((event, i) => ({ ...event, n: i + 1 }));

test('commands of one client are read with the prefix that another one changes before them', async () => {
  const polls = '+HS'.repeat(7);
  for (const [first, parts, command] of [
    ['^XA^CT+^XZ', [`${polls}+JA`], '~JA'],
    ['^XA^CT+^XZ', [`${polls}+J`, 'A'], '~JA'],
    ['^XA^CT+^FDno^FS^PQ9^XZ', [`${polls}+JA`.replaceAll('+', '~')], '~JA'], // refused
  ]) {
    for (const wait of [0, 160, 550]) {
      const configs = { tcpDelay: 300, maxWaitingLabels: 2 };
      const { printer, printed, jobs, connect, advance, resume } = create(configs);
      await printer.receive(ABC);
      const [one, two] = [connect(), connect()];
      one.send(first);
      await advance(wait);
      for (const part of parts) {
        two.send(part);
        await advance(20);
      }
      await advance(1000);
      assert.deepEqual([two.isReset, two.received.split('\x02030').length], [false, 8], `${first} ${wait}`);
      assert.equal(jobs.filter((job) => job === command).length, 1);
      await resume();
      assert.deepEqual(printed, []);
    }
  }
  // Data is only read later, but not without a limit
  const { connect, advance } = create({ tcpDelay: 300 });
  const [one, two] = [connect(), connect()];
  one.send('^XA^CT+^XZ');
  await advance(160);
  two.send('x'.repeat(ABC.length + 1024 - 10));
  assert.equal(two.isReset, false);
  two.send('x');
  assert.equal(two.isReset, true);
});

test('after a refused label, the connection goes on with a limit of labels, and is reset with one of bytes', async () => {
  for (const [configs, wait] of [0, 20, 200].flatMap((wait) => [
    [{ maxWaitingLabels: 1, maxPendingBytes: 0 }, wait],
    [{}, wait],
  ])) {
    const { printer, printed, errors, connect, advance, resume } = create({ tcpDelay: 0, ...configs });
    await printer.receive(ABC);
    const sock = connect();
    sock.send(XYZ);
    if (wait) await advance(wait);
    sock.send('~JA~HS');
    await advance(700);
    const goesOn = 'maxWaitingLabels' in configs;
    assert.deepEqual([sock.isReset, errors.length, printer.status.waiting], [!goesOn, 1, goesOn ? 0 : 1]);
    assert.equal(sock.received.split(',')[4], goesOn ? '000' : undefined);
    await resume();
    assert.deepEqual(printed, goesOn ? [] : ['abc']);
  }
});

test('the trace tells how many bytes a full printer has lost', async () => {
  const large = 'x'.repeat(2000);
  for (const [tcpDelay, parts, lost] of [
    [0, [ABC + XYZ], [30, 0]],
    [0, [ABC, XYZ], [30, 0]],
    [300, [ABC, XYZ], [30, 0]],
    [0, [`${ABC + XYZ}^XA^FD`], [36, 0]], // with what follows
    [0, [ABC + large], [2000 - 1024, 1054]], // too much at once: what waits is not read yet
    [300, [ABC, large], [2000 - 1024, 1054]],
  ]) {
    const { printer, printed, connect, advance, resume } = create({ tcpDelay });
    const dropped = [];
    printer.on('trace', ({ type, bytes, waiting = 0 }) => type === 'dropped' && dropped.push([bytes, waiting]));
    const sock = connect();
    for (const part of parts) {
      sock.send(part);
      await advance(200);
    }
    await advance(1000);
    await resume();
    const name = `${tcpDelay} ms, ${parts.map(({ length }) => length)}`;
    assert.deepEqual([dropped, printed, printer.pendingBytes], [[lost], ['abc'], 0], name);
  }
});

test('a full printer stores a format and changes settings over TCP', async () => {
  const { printer, errors, connect, advance } = create({ tcpDelay: 0 });
  await printer.receive(ABC);
  const sock = connect();
  sock.send('^XA^DFR:A.ZPL^FO9,9^FN1^FS^XZ');
  await advance(110);
  sock.send('^XA^CT+^XZ^XA^DFR:B.ZPL^FO9,9^F');
  await advance(110);
  sock.send('N1^FS^XZ+HS');
  await advance(300);
  assert.deepEqual([sock.isReset, errors, printer.files.length], [false, [], 2]);
  assert.match(sock.received, /^\x02030,/);
  sock.send('^XA^XFR:A.ZPL^FN1^FDxyz^FS^XZ');
  await advance(300);
  assert.deepEqual([sock.isReset, printer.status.waiting], [true, 1]);
});

const FORM = '^XA^DFR:F.ZPL^FS^FO10,10^A0N,24^FD12345678901234567890^FS^XZ';
const RECALL = '^XA^XFR:F.ZPL^FS^XZ'; // 19 bytes
const EXPANDED = '^XA^FO10,10^A0N,24^FD12345678901234567890^FS^FS^XZ'; // the same label, 50 bytes

test('nothing after a recalled label that does not fit is handled, as after the same label without a recall', async () => {
  const base64 = (zpl) => Buffer.from(zpl).toString('base64');
  const post = (zpl) => `POST / HTTP/1.1\r\n\r\n${zpl}`;
  for (const [tcpDelay, wait] of [0, 300].flatMap((delay) => [0, 20, 230].map((wait) => [delay, wait]))) {
    for (const zpl of [EXPANDED, RECALL, ...(wait ? [] : [base64, post])]) {
      const { printer, printed, errors, connect, advance, resume } = create({ tcpDelay, maxPendingBytes: 60 });
      const dropped = [];
      printer.on('trace', ({ type, bytes, waiting }) => type === 'dropped' && dropped.push([bytes, waiting]));
      await printer.receive(FORM);
      await printer.receive(ABC);
      const [sock, other] = [connect(), connect()];
      const isWrapped = typeof zpl === 'function';
      const parts = isWrapped ? [zpl(`${RECALL}^XA^CT+^XZ~JA~HS`)] : [zpl, '^XA^CT+^XZ~JA~HS'];
      if (wait) {
        sock.send(parts[0]);
        await advance(wait);
        sock.send(parts[1]);
      } else sock.send(parts.join(''));
      await advance(1000);
      const name = `${tcpDelay} ms, ${wait} ms, ${isWrapped ? zpl.name : zpl}`;
      if (zpl === post) {
        assert.deepEqual([sock.isReset, dropped], [false, []], name);
        assert.match(sock.received, /^HTTP\/1\.1 507 .*"success":false.*"refused":1}/s, name);
      } else {
        assert.deepEqual([sock.isReset, sock.received.includes('\x02')], [true, false], name);
        assert.ok(errors.some((message) => /was reset, because the printer is full/.test(message)));
      }
      const isApart = wait > 100 && !tcpDelay; // it was reset before the rest came
      if (!isWrapped) assert.deepEqual(dropped, [[isApart ? zpl.length : parts.join('').length, 0]], name);
      other.send('~HS'); // the prefixes are as before
      await advance(1000);
      assert.match(other.received, /^\x02030,0,1,/, name);
      await resume();
      assert.deepEqual(printed, ['abc'], name);
    }
  }
});

test('a recalled label that fits is printed, and one with too many copies does not end the connection', async () => {
  for (const [configs, printedThen] of [
    [{ maxPendingBytes: 80 }, ['abc', '12345678901234567890', 'xyz']],
    [{ maxPendingBytes: 0, maxWaitingLabels: 2 }, ['abc', 'xyz']],
  ]) {
    const { printer, printed, errors, connect, advance, resume } = create({ tcpDelay: 0, ...configs });
    await printer.receive(FORM);
    await printer.receive(ABC);
    const sock = connect();
    sock.send(configs.maxWaitingLabels ? RECALL.replace('^XZ', '^PQ2^XZ') + XYZ : RECALL);
    await advance(200);
    assert.deepEqual([sock.isReset, errors.length], [false, configs.maxWaitingLabels ? 1 : 0]);
    await resume();
    if (!configs.maxWaitingLabels) await printer.receive(XYZ);
    assert.deepEqual(printed, printedThen);
  }
});

test('commands within a recalled label count before it is refused, and over HTTP those after it do too', async () => {
  const { printer, connect, advance } = create({ tcpDelay: 0, maxPendingBytes: 60 });
  await printer.receive(FORM);
  await printer.receive(ABC);
  assert.equal(await printer.receive(`${RECALL}~JA`), 1);
  assert.equal(printer.status.waiting, 0);
  await printer.receive(ABC);
  const sock = connect();
  sock.send(RECALL.replace('^XA', '^XA~JA')); // it makes room
  await advance(200);
  assert.deepEqual([sock.isReset, printer.status.waiting], [false, 1]);
});

test('a full printer stores an image that is not printed, wherever its ZPL is cut', async () => {
  const image = `${XYZ.slice(0, -3)}^ISR:SNAP.GRF,N^FS^XZ`;
  const cuts = [27, image.indexOf('^IS'), image.indexOf(',N'), image.indexOf('N^FS'), image.length - 3];
  const cases = [0, 300].flatMap((delay) => cuts.flatMap((cut) => [50, 99, 101, 175].map((gap) => [delay, cut, gap])));
  const zpl = new Set();
  for (const [tcpDelay, cut, gap] of cases) {
    const { printer, printed, errors, connect, advance, resume } = create({ tcpDelay }, 1000, drawDot);
    await printer.receive(ABC);
    const sock = connect();
    sock.send(image.slice(0, cut));
    await advance(gap);
    sock.send(image.slice(cut));
    await advance(500);
    assert.deepEqual([sock.isReset, errors, printer.status.waiting], [false, [], 1], `${tcpDelay}, ${cut}, ${gap}`);
    assert.deepEqual(printer.files.map(({ name }) => name).length, 1);
    zpl.add(JSON.stringify(printer.storedFiles));
    await resume();
    assert.deepEqual(printed, ['abc']);
  }
  assert.equal(zpl.size, 1);
  // The same with a label that is printed
  for (const rest of ['^ISR:SNAP.GRF,Y^FS^XZ', '^FS^XZ', '']) {
    const { printer, printed, connect, advance, resume } = create({ tcpDelay: 0 }, 1000, drawDot);
    await printer.receive(ABC);
    const sock = connect();
    sock.send(image.slice(0, 27));
    await advance(175);
    assert.equal(sock.isReset, false);
    sock.send(rest);
    await advance(rest ? 200 : 3200);
    await resume();
    assert.deepEqual([sock.isReset, printer.files.length, printed], [true, 0, ['abc']], rest);
  }
});

test('an incomplete label that does not fit takes no room from the labels of others', async () => {
  const { printer, printed, errors, connect, advance, resume } = create({ tcpDelay: 0, maxPendingBytes: 60 });
  await printer.receive(ABC);
  const [one, two] = [connect(), connect()];
  one.send(EXPANDED.slice(0, -3));
  await advance(200);
  two.send(XYZ);
  await advance(200);
  assert.deepEqual([one.isReset, two.isReset, errors, printer.status.waiting], [false, false, [], 2]);
  one.send('^XZ');
  await advance(200);
  assert.deepEqual([one.isReset, two.isReset], [true, false]);
  await resume();
  assert.deepEqual([printed, printer.pendingBytes], [['abc', 'xyz'], 0]);
});
