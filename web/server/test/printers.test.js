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
  const store = { defaults, load: () => [first], save() {}, files: nothing, waiting: nothing };
  printers = new Printers({ store, broadcast() {} });
});
afterEach(() => printers.list.forEach((printer) => printer.remove()));

const listed = (key) => printers.list.map(({ settings }) => settings[key]);

/** Takes the first free port from this one on, as another program. */
async function take(t, port) {
  const server = net.createServer();
  t.after(() => server.close());
  server.on('error', () => server.listen(++port, '0.0.0.0'));
  server.listen(port, '0.0.0.0');
  await once(server, 'listening');
  return port;
}

test('a new printer gets a port that no other program uses', async (t) => {
  const { settings } = await printers.add();
  const port = Number(settings.port);
  const taken = await take(t, port + 1);
  const added = await printers.add();
  await added.start();
  assert.ok(Number(added.settings.port) > taken, `${added.settings.port} after ${taken}`);
  // It would be the next one, but a port that somebody asks for is not changed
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
