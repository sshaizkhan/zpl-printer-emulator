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

test('a printer that cannot go back to its old address either is off, and tells both reasons', async (t) => {
  const [busy, other] = [net.createServer(), net.createServer()];
  const port = await listen(other);
  await new Promise((resolve) => other.close(resolve));
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1', name: 'One', host: '127.0.0.1', port }, {});
  const statuses = [];
  printer.on('message', (name, data) => name === 'tcp-status' && statuses.push(data.running));
  await printer.start();
  t.after(() => [busy, other].forEach((server) => server.close()));

  // Another program takes the old port as soon as it is free
  const { virtual } = printer;
  const stop = virtual.stop.bind(virtual);
  const start = virtual.start.bind(virtual);
  virtual.stop = () => {
    stop();
    virtual.start = async () => {
      if (!other.listening) await listen(other, port);
      return start();
    };
  };
  const change = printer.configure({ port: await listen(busy), name: 'Two' });
  await assert.rejects(change, ({ status, message }) => {
    assert.equal(status, 409);
    assert.match(message, /EADDRINUSE.*The printer is off.*EADDRINUSE/);
    return true;
  });
  assert.deepEqual([printer.settings.isOn, printer.settings.port, printer.settings.name], [false, port, 'One']);
  assert.deepEqual(printer.tcpStatus, { running: false, host: '127.0.0.1', port });
  assert.equal(statuses.at(-1), false);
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
