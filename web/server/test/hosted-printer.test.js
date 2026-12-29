const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const { defaults } = require('../../../core');
const { HostedPrinter } = require('../hosted-printer');

async function listen(server, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return String(server.address().port);
}

const DELAYED = '^XA^FO10,10^A0N,24^FDDELAYED^FS^XZ';

async function start(t, configs) {
  const server = net.createServer();
  const port = await listen(server); // a free one
  await new Promise((resolve) => server.close(resolve));
  const settings = { ...defaults, id: 'printer-1', name: 'One', host: '127.0.0.1', port, ...configs };
  const printer = new HostedPrinter(settings, {});
  t.after(() => printer.remove());
  await printer.start();
  return printer;
}

async function send(printer, data) {
  const sock = net.connect(printer.settings.port, '127.0.0.1');
  sock.on('error', () => {});
  await once(sock, 'connect');
  const received = once(printer.virtual, 'received');
  sock.write(data);
  await received;
  return sock;
}

async function until(isTrue) {
  while (!isTrue()) await new Promise((resolve) => setTimeout(resolve, 5));
}

// Until this is a job that a tcpDelay holds
const isDelayed = (virtual, text) => virtual.tcp.intake.schedule.items.some(({ data }) => data.includes(text));

const textsOf = ({ labels }) => labels.map(({ fields }) => fields[0].data).reverse();

test('when a printer cannot move, it stays as it is, with what it has received', async (t) => {
  const busy = net.createServer();
  const busyPort = await listen(busy);
  t.after(() => busy.close());
  // The second address has the same port, so the printer cannot listen at both
  for (const address of [{ port: busyPort }, { host: '192.0.2.1' }]) {
    const printer = await start(t, { tcpDelay: 1000 });
    const { virtual } = printer;
    const messages = [];
    printer.on('message', (name, data) => name === 'tcp-status' && messages.push(data));
    const partial = await send(printer, '^XA^FO10,10^A0N,24^FDPART');
    await send(printer, DELAYED);
    await until(() => isDelayed(virtual, 'PART') && isDelayed(virtual, 'DELAYED'));
    const before = virtual.pendingBytes;

    await assert.rejects(printer.configure({ ...address, name: 'Two' }), {
      status: 409,
      message: /EADDRINUSE|EADDRNOTAVAIL/,
    });
    assert.deepEqual([virtual.running, isDelayed(virtual, 'DELAYED'), virtual.pendingBytes], [true, true, before]);
    assert.deepEqual([printer.settings.isOn, printer.settings.name], [true, 'One']);
    assert.deepEqual(
      messages.map(({ running, error }) => [running, !!error]),
      [[true, true]]
    );

    await send(printer, DELAYED.replace('DELAYED', 'AFTER'));
    await until(() => isDelayed(virtual, 'AFTER'));
    partial.write('IAL^FS^XZ'); // the connection is still open
    await until(() => printer.labels.length === 3);
    assert.deepEqual(textsOf(printer), ['DELAYED', 'AFTER', 'PARTIAL']);
    assert.equal(virtual.pendingBytes, 0);
  }
});

test('a printer that has moved starts anew, like one that was switched off and on', async (t) => {
  const printer = await start(t, { tcpDelay: 1000 });
  const oldPort = printer.settings.port;
  const sock = await send(printer, DELAYED);
  await until(() => isDelayed(printer.virtual, 'DELAYED'));
  const free = net.createServer();
  const port = await listen(free);
  await new Promise((resolve) => free.close(resolve));
  const closed = once(sock, 'close');
  await printer.configure({ port, tcpDelay: 0 });
  await closed;
  assert.deepEqual([printer.virtual.pendingBytes, printer.tcpStatus.port], [0, port]);
  await send(printer, DELAYED.replace('DELAYED', 'NEW'));
  await until(() => printer.labels.length === 1);
  assert.deepEqual(textsOf(printer), ['NEW']);
  const old = net.connect(oldPort, '127.0.0.1');
  const [error] = await once(old, 'error');
  assert.equal(error.code, 'ECONNREFUSED');
});

test('a printer that cannot go back to its old address either is off, and tells both reasons', async (t) => {
  const printer = await start(t, { tcpDelay: 60000 });
  const { port } = printer.settings;
  const statuses = [];
  printer.on('message', (name, data) => name === 'tcp-status' && statuses.push(data.running));
  await send(printer, DELAYED);
  await until(() => isDelayed(printer.virtual, 'DELAYED'));

  // Another program takes the old address as soon as it is free
  const other = net.createServer();
  t.after(() => other.close());
  const { server } = printer.virtual;
  const listenAgain = server.listen.bind(server);
  server.listen = async (...args) => {
    await listen(other, port);
    listenAgain(...args);
  };
  await assert.rejects(printer.configure({ host: '192.0.2.1', name: 'Two' }), ({ status, message }) => {
    assert.equal(status, 409);
    assert.match(message, /EADDRNOTAVAIL.*The printer is off.*EADDRINUSE/);
    return true;
  });
  assert.deepEqual([printer.settings.isOn, printer.settings.port, printer.settings.name], [false, port, 'One']);
  assert.deepEqual(printer.tcpStatus, { running: false, host: '127.0.0.1', port });
  assert.equal(statuses.at(-1), false);
  assert.equal(printer.virtual.pendingBytes, 0);
});

test('a printer that is removed while it moves does not listen any more', async (t) => {
  const printer = await start(t);
  const free = net.createServer();
  const port = await listen(free);
  await new Promise((resolve) => free.close(resolve));
  const moving = printer.virtual.move({ host: '127.0.0.1', port });
  printer.remove();
  assert.deepEqual(await moving, { error: 'The printer was stopped' });
  await listen(net.createServer().unref(), port);
});

test('changes that are sent at the same time are made one after the other', async (t) => {
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1', name: 'One', host: '127.0.0.1', port: '0' }, {});
  t.after(() => printer.remove());
  await printer.start();
  await Promise.all([printer.configure({ host: '0.0.0.0' }), printer.configure({ host: '127.0.0.1' }), printer.stop()]);
  assert.equal(printer.virtual.running, false);
  assert.deepEqual([printer.settings.isOn, printer.settings.host], [false, '127.0.0.1']);

  const starting = printer.start();
  printer.remove();
  await assert.rejects(starting, /removed/);
  assert.equal(printer.virtual.running, false);
});

test('a recording waits for the scenario to end, and a new one replaces it', async () => {
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1', name: 'One' }, {});
  assert.throws(() => printer.recording, { status: 404 });
  printer.runScenario({ version: 1, steps: [{ printed: 1, set: { zplPaperOut: true } }] });
  assert.throws(() => printer.startRecording({ redacted: true }), { status: 409 });
  printer.cancelScenario();
  printer.startRecording({ redacted: true });
  await printer.print('~HI');
  assert.equal(printer.diagnostics(0).recording.running, true);
  assert.ok(printer.recording.events.length);
  printer.startRecording({ redacted: false });
  assert.deepEqual([printer.recording.redacted, printer.recording.events.length], [false, 0]);
  printer.removeRecording();
  assert.equal(printer.diagnostics(0).recording, null);
});

test('the times of a label come from the printer, whatever the clock of the computer says', async (t) => {
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1' }, {});
  t.after(() => printer.remove());
  const time = 1767225600000;
  t.mock.method(Date, 'now', () => time + 3600000);
  const label = { zpl: '^XA^XZ', image: Buffer.from(''), width: 1, height: 1, queued: time };
  // Two copies, one right after the other
  printer.virtual.emit('label', { ...label, id: 'one', started: time + 0.2, finished: time + 500.7 });
  printer.virtual.emit('label', { ...label, id: 'two', started: time + 500.8, finished: time + 1001.1 });
  const [two, one] = printer.labels;
  assert.equal(one.timestamp, '2026-01-01T00:00:00.500Z');
  assert.ok(one.queuedAt <= one.startedAt && one.startedAt <= one.timestamp);
  assert.ok(two.startedAt >= one.timestamp && two.startedAt <= two.timestamp);
});
