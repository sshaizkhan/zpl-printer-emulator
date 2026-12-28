// Limits for what a printer keeps: maxPendingBytes and maxWaitingLabels
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const { VirtualPrinter, defaults } = require('..');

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
  sock.write('x'.repeat(200));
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
  sock.write('~HI'); // three bytes, one fits
  await closed(sock);
  assert.equal(printer.pendingBytes, size);
  printer.stop();
  assert.equal(printer.pendingBytes, 0);
});

test('0 is no limit', async () => {
  const printer = create({ zplPaperOut: true, maxPendingBytes: '0', maxWaitingLabels: 0 });
  assert.equal(await printer.receive(label('a', 1000)), 0);
  assert.equal(await bufferFull(printer), '0');
});
