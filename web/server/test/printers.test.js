// The list of printers: ports and names of new ones
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const { defaults } = require('../../../core');
const { Printers } = require('../printers');

const nothing = { load: () => [], save() {}, remove() {} };
let printers;
beforeEach(() => {
  const first = { ...defaults, id: 'printer-1', name: 'Printer 1' };
  const store = { defaults, load: () => [first], exists: () => true, save() {}, files: nothing, waiting: nothing };
  printers = new Printers({ store, broadcast() {} });
});
afterEach(() => printers.list.forEach((printer) => printer.remove()));

const listed = (key) => printers.list.map(({ settings }) => settings[key]);

/** Takes the first free port from this one on, as another program. */
async function take(t, port, host = '0.0.0.0') {
  const server = net.createServer();
  t.after(() => server.close());
  server.on('error', () => server.listen(++port, host));
  await new Promise((resolve) => server.on('listening', resolve).listen(port, host));
  return port;
}

test('a new printer gets a port that no other program uses', async (t) => {
  const { settings } = await printers.add();
  const port = Number(settings.port);
  const taken = await take(t, port + 1);
  const added = await printers.add();
  // Lower ones can be free again, because tests in other files use ports at the same time
  assert.notEqual(Number(added.settings.port), taken);
  await added.start();
  // A port that somebody asks for is not changed
  await added.stop();
  await added.configure({ port: taken });
  await assert.rejects(added.start(), { status: 409, message: /EADDRINUSE/ });
});

test('printers that are added at the same time get different ports and names', async () => {
  await Promise.all(Array.from({ length: 5 }, () => printers.add()));
  for (const key of ['port', 'name', 'id']) assert.equal(new Set(listed(key)).size, 6, key);
});

test('a new printer gets a name that no other one has', async () => {
  for (let i = 0; i < 3; i++) await printers.add();
  printers.remove(printers.list[2].id);
  await printers.add('');
  assert.deepEqual(listed('name'), ['Printer 1', 'Printer 2', 'Printer 4', 'Printer 5']);
  await printers.add('Warehouse');
  await printers.add(null); // as .NET sends no name
  assert.deepEqual(listed('name').slice(4), ['Warehouse', 'Printer 6']);
  await assert.rejects(printers.add({}), { status: 400, message: /^name must be text/ });
  assert.equal(printers.list.length, 6);
});

test('without a free port, no printer is added', async (t) => {
  t.mock.method(net, 'createServer', () => {
    const server = new (require('node:events').EventEmitter)();
    server.listen = () => queueMicrotask(() => server.emit('error', { code: 'EACCES' }));
    return server;
  });
  await assert.rejects(printers.add(), { status: 409, message: /No port is free/ });
  assert.equal(printers.list.length, 1);
});

test('a new printer does not get a port that a program only uses at 127.0.0.1', async (t) => {
  const taken = await take(t, 9101, '127.0.0.1');
  const { createServer } = net;
  // On macOS and Windows, another program can listen at 0.0.0.0 then
  t.mock.method(net, 'createServer', (...args) => {
    const server = createServer(...args);
    const listen = server.listen.bind(server);
    server.listen = (port, host) => listen(host === '0.0.0.0' && port === taken ? 0 : port, host);
    return server;
  });
  for (;;) {
    const port = Number((await printers.add()).settings.port);
    assert.notEqual(port, taken);
    if (port > taken) break;
  }
});

test('the port of a new printer is kept until it is started, moved or removed', async (t) => {
  const isTaken = async (port) => (await take(t, Number(port))) !== Number(port);
  const [started, moved, removed] = [await printers.add(), await printers.add(), await printers.add()];
  for (const { settings } of [started, moved, removed]) assert.equal(await isTaken(settings.port), true);
  await started.start();
  // The port is that of the printer from now on
  await started.start();
  await assert.rejects(started.configure({ host: '192.0.2.1' }), { status: 409 });
  const client = net.connect(started.settings.port, '127.0.0.1');
  client.end('~HI'); // it still gets its reply
  assert.match(String((await once(client, 'data'))[0]), /ZPL-EMULATOR/);
  await moved.configure({ port: '1' });
  printers.remove(removed.id);
  for (const { heldPort } of [started, moved, removed]) assert.equal(heldPort.take(), undefined);
});

test('a printer whose port is taken at the start tells why it is off', async (t) => {
  const port = await take(t, 30000 + (process.pid % 10000), '127.0.0.1');
  const [printer] = printers.list;
  Object.assign(printer.settings, { host: '127.0.0.1', port, isOn: true });
  const logged = t.mock.method(console, 'error', () => {});
  const told = new Promise((resolve) => printer.on('message', (name, data) => name === 'tcp-status' && resolve(data)));
  printers.startAll();
  assert.match((await told).error, /EADDRINUSE/);
  assert.match(printers.summary().tcpStatuses['printer-1'].error, /EADDRINUSE/);
  assert.match(logged.mock.calls[0].arguments.join(' '), /"Printer 1".*EADDRINUSE/);

  // Something else on this computer can have the next port, such as a test of another file
  const startAt = async (next, tries = 20) => {
    await printer.configure({ port: next });
    await printer.start().catch((err) => {
      if (!tries || !/EADDRINUSE/.test(err.message)) throw err;
      return startAt(next + 1, tries - 1);
    });
  };
  await startAt(port + 1000);
  assert.equal('error' in printer.tcpStatus, false);
});
