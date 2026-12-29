const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const path = require('node:path');
const { defaults, replay } = require('../../../core');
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
  const { error, ...status } = printer.tcpStatus;
  assert.deepEqual(status, { running: false, host: '127.0.0.1', port });
  assert.match(error, /EADDRNOTAVAIL/);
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

test('a setting that is not valid is refused with its reason, and changes nothing', async (t) => {
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1', name: 'One' }, {});
  t.after(() => printer.remove());
  const before = { ...printer.settings };
  for (const [changes, message] of [
    [
      { unit: 'mm', width: '50', height: '30' },
      /^unit must be 1 \(in\), 2 \(cm\), 3 \(mm\) or 4 \(pixels\), not "mm"$/,
    ],
    [{ width: 100, height: 150 }, /^width must be above 0 and at most 15 inches, not 100\./],
    [{ width: '4in' }, /^width must be a number above 0/],
    [{ height: null }, /^height must be a number above 0/],
    [{ density: '203' }, /^density must be 6, 8, 12 or 24/],
    [{ filetype: 'png' }, /^filetype must be 1/],
    [{ zplPaperOut: 'yes' }, /^zplPaperOut must be true or false, not "yes"$/],
    [{ zplPaperOut: null }, /^zplPaperOut must be true or false/],
    [{ name: { a: 1 } }, /^name must be text/],
    [{ name: '' }, /^name must be text that is not empty, not ""$/],
    [{ name: '  ' }, /^name must be text that is not empty/],
    [{ zplPaperout: true }, /^There is no setting "zplPaperout", only "zplPaperOut"$/],
    [{ size_from_zpl: true }, /^There is no setting "size_from_zpl", only "sizeFromZpl"$/],
    [{ paperOut: undefined, colour: 'red' }, /^There is no setting "paperOut"$/],
    [{ constructor: 1 }, /^There is no setting "constructor"$/],
    [{ port: 0 }, /^port must be a whole number between 1 and 65535/],
    [{ profile: 'none' }, /^There is no profile none$/],
  ]) {
    await assert.rejects(printer.configure({ model: 'OTHER', ...changes }), { status: 400, message });
  }
  assert.deepEqual(printer.settings, before);

  // As they can come from forms and other languages
  await printer.configure({ width: 50, height: '30.0', unit: 3, density: 12, zplPaperOut: 'true', path: null });
  const { width, height, unit, density, zplPaperOut, path } = printer.settings;
  assert.deepEqual([width, height, unit, density, zplPaperOut, path], [50, '30', '3', '12', true, null]);
  await assert.rejects(printer.configure({ unit: '1' }), /^Error: width must be above 0 and at most 15 inches, not 50/);
});

test('all settings can be sent back, also what a client cannot change, or an older version has saved', async (t) => {
  const settings = { ...defaults, id: 'printer-1', name: '', isOn: false, counter: 3, ofOldVersion: 1 };
  const printer = new HostedPrinter(settings, {});
  t.after(() => printer.remove());
  const before = { ...printer.settings };
  await printer.configure({ ...before, id: 'other', isOn: true, counter: 9 });
  assert.deepEqual(printer.settings, before);
});

test('changes that are only possible one after the other are checked in their order', async (t) => {
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1', name: 'One' }, {});
  t.after(() => printer.remove());
  await Promise.all([printer.configure({ unit: '3' }), printer.configure({ width: '100' })]);
  assert.deepEqual([printer.settings.unit, printer.settings.width], ['3', '100']);
});

test('a label is printed without a barcode that cannot have its data, and a notification tells so', async (t) => {
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1', name: 'One' }, {});
  t.after(() => printer.remove());
  const notifications = [];
  printer.on('message', (name, data) => name === 'notification' && notifications.push(data));
  await printer.print('^XA^FO50,50^BZN,50,Y^FD12345-6789^FS^FO50,200^A0N,50^FDx^FS^XZ');
  assert.deepEqual(textsOf(printer), ['x']);
  const problem = 'The barcode ^BZ is not printed: POSTNET/PLANET data must be ASCII digits';
  assert.deepEqual(printer.renderErrors, [problem]);
  assert.deepEqual([notifications.length, notifications[0].type], [1, 'error']);
  assert.ok(notifications[0].text.includes(problem));
});

test('a size of an older version that is too large can be changed, and does not stop other changes', async (t) => {
  const settings = { ...defaults, id: 'printer-1', name: 'One', width: '100', height: '150' };
  const printer = new HostedPrinter(settings, {});
  t.after(() => printer.remove());
  await printer.print('^XA^FO50,50^A0N,50^FDx^FS^XZ');
  assert.match(printer.renderErrors[0], /^This label of 100 x 150 inches \(20300 x 30450 dots\) cannot be rendered/);
  await printer.configure({ name: 'Two' });
  await printer.configure({ width: '4', height: '6' });
  await printer.print('^XA^FO50,50^A0N,50^FDx^FS^XZ');
  assert.equal(printer.labels.length, 1);
});

test('a new roll without a number is like the one before, also if that is endless', async (t) => {
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1', name: 'One' }, {});
  t.after(() => printer.remove());
  const roll = () => [printer.settings.rollSize, printer.settings.labelsLeft];
  printer.refill();
  assert.deepEqual(roll(), [null, null]);
  printer.refill(5, 2);
  assert.deepEqual(roll(), [5, 2]);
  printer.refill();
  assert.deepEqual(roll(), [5, 5]);
  printer.refill(null);
  printer.refill();
  assert.deepEqual(roll(), [null, null]);
  assert.throws(() => printer.refill(''), { status: 400, message: /^labels must be a whole number/ });
  assert.throws(() => printer.refill(5, 6), { status: 400, message: /^left must be a whole number between 0 and 5/ });
});

test('a label that cannot be saved is in the log, the status and the diagnostics', async (t) => {
  const settings = { ...defaults, id: 'printer-1', name: 'One', saveLabels: true, path: path.join(__filename, 'x') };
  const printer = new HostedPrinter(settings, {});
  t.after(() => printer.remove());
  const log = t.mock.method(console, 'error', () => {});
  assert.equal(printer.currentStatus.saveErrors, undefined);
  printer.startRecording({ redacted: true });
  for (const filetype of ['1', '2', '3']) {
    await printer.configure({ filetype });
    await printer.print('^XA^FO20,20^A0N,30^FDx^FS^PQ2^XZ');
  }
  assert.equal(log.mock.callCount(), 6);
  const reason = /ENOTDIR|EEXIST|ENOENT/;
  for (const { arguments: words } of log.mock.calls) assert.match(words.join(' '), /^Save error: /);
  assert.equal(printer.currentStatus.saveErrors.length, 6);
  assert.match(printer.currentStatus.saveErrors[0], reason);
  const events = printer.diagnostics(0).events.filter(({ type }) => type === 'not-saved');
  assert.deepEqual(
    events.map(({ label, copy }) => [label, copy]),
    [
      [1, 1],
      [1, 2],
      [2, 1],
      [2, 2],
      [3, 1],
      [3, 2],
    ]
  );
  assert.match(events[0].message, reason);
  const recorded = printer.recording.events.filter(({ type }) => type === 'not-saved');
  assert.deepEqual([recorded.length, recorded[0].message], [6, undefined]); // it can name a folder

  assert.equal(printer.labels.length, 6);
  printer.clearLabels();
  assert.equal(printer.currentStatus.saveErrors, undefined);
});

test('a label that could not be saved is no difference in a replay', async (t) => {
  t.mock.method(console, 'error', () => {});
  const settings = { ...defaults, id: 'printer-1', name: 'One', saveLabels: true, path: path.join(__filename, 'x') };
  const printer = new HostedPrinter(settings, {});
  t.after(() => printer.remove());
  printer.startRecording({ redacted: false });
  await printer.print('^XA^FO20,20^A0N,30^FDx^FS^XZ');
  assert.equal((await replay(printer.recording)).match, true);
});

test('the positions of fields are in the dots of the printer', async (t) => {
  const printer = await start(t, { density: '12' });
  await printer.print('^XA^MUM^FO10,5^MUD^A0N,30^FDx^FS^XZ');
  assert.deepEqual(printer.labels[0].fields, [{ type: 'text', data: 'x', x: 120, y: 60 }]);
});

test('the old name of a warning still works', async (t) => {
  const printer = new HostedPrinter({ ...defaults, id: 'printer-1', name: 'One' }, {});
  t.after(() => printer.remove());
  const needsCalibration = async () => /WARNINGS: +1 0+ 0+1\b/.test(await printer.print('~HQES'));
  await printer.configure({ hqesNeedToCalibrateMedia: true });
  assert.equal(await needsCalibration(), true);
  await printer.configure({ hqesRibbonNearEnd: false });
  assert.equal(await needsCalibration(), false);

  printer.startRecording({ redacted: false });
  await printer.configure({ hqesRibbonNearEnd: true });
  assert.equal(await needsCalibration(), true);
  printer.recorder.stop();
  const text = JSON.stringify(printer.recording).replaceAll('hqesNeedToCalibrateMedia', 'hqesRibbonNearEnd');
  assert.equal((await replay(JSON.parse(text))).match, true);
  printer.runScenario({ version: 1, steps: [{ after: 0, set: { hqesRibbonNearEnd: false } }] });
  await until(() => printer.scenario.state === 'done');
  assert.equal(await needsCalibration(), false);
});

test('fields have the printed position when the ZPL leaves it out', async (t) => {
  const printer = await start(t, {});
  const positions = async (zpl) => {
    await printer.print(`^XA${zpl}^XZ`);
    return printer.labels[0].fields.map(({ x, y }) => [x, y]);
  };
  const bars = '^BY2^BCN,50,N^FD123^FS';
  assert.deepEqual(await positions(`^LH5,5^FO50,200${bars}^FT^A0N,30^FDx^FS`), [
    [50, 200],
    [186, 250],
  ]);
  assert.deepEqual(
    await positions('^FT50,100^A0N,30^FDa^FS^FT200^FDb^FS^FT,300^FN1^FS^FO9,9^FN1^FDc^FS').then((all) => all[1]),
    [200, 100]
  );
  assert.deepEqual(await positions('^LH5,5^FO1,1^FM50,60,50,300^B7N,3^FDabc^FS'), [[50, 60]]);
  // Without one, the ZPL of the label stays as it is
  assert.match(printer.labels[1].zpl, /\^FT200\^FD/);
});
