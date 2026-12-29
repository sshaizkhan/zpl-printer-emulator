// The event trace, and what is made of it: the timeline, recordings and their replay
const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { ManualClock, Recorder, Timeline, VirtualPrinter, defaults, findRecordingProblem, replay } = require('..');

const label = (text, copies = 1) => `^XA^FO9,9^A0N,30^FD${text}^FS^PQ${copies}^XZ`;
const render = async (zpl) => Buffer.from(`image of ${zpl}`);

async function startPrinter(t, configs) {
  const printer = new VirtualPrinter({ ...defaults, host: '127.0.0.1', port: '0', ...configs }, { render });
  printer.events = [];
  printer.on('trace', (event) => printer.events.push(event));
  printer.timeline = new Timeline(printer);
  printer.on('render-error', () => {});
  t.after(() => printer.remove());
  assert.equal(await printer.start(), null);
  return printer;
}

/** Resolves once so many events of a type have happened. Those before count too. */
async function until(printer, type, count = 1) {
  const enough = () => printer.events.filter((event) => event.type === type).length >= count;
  while (!enough()) await new Promise((resolve) => printer.once('trace', resolve));
}

async function connect(printer) {
  const sock = net.connect(printer.server.address().port, '127.0.0.1');
  sock.on('error', () => {});
  sock.resume();
  await new Promise((resolve) => sock.once('connect', resolve));
  return sock;
}

const change = (printer, changes) => {
  Object.assign(printer.configs, changes);
  printer.update();
};

const typesOf = (events, ...types) => events.filter(({ type }) => types.includes(type));

// Through JSON, as a file
const save = (recorder) => JSON.parse(JSON.stringify(recorder.recording));

test('the timeline tells why a label waited, and which client has sent it', async (t) => {
  const printer = await startPrinter(t);
  const [one, two] = [await connect(printer), await connect(printer)];
  await until(printer, 'connected', 2);
  change(printer, { zplPaperOut: true });
  one.write(label('Held'));
  await until(printer, 'queued');
  two.write('~HS');
  await until(printer, 'reply-sent');
  change(printer, { zplPaperOut: false });
  await until(printer, 'printed');
  one.destroy();
  await until(printer, 'disconnected');
  await connect(printer); // again
  await until(printer, 'connected', 3);

  const events = printer.timeline.after();
  assert.deepEqual(
    events.map(({ seq }) => seq),
    events.map((_, i) => i + 1)
  );
  const find = (type) => events.filter((event) => event.type === type);
  assert.deepEqual(
    find('connected').map(({ connection }) => connection),
    [1, 2, 3]
  );
  const [job, query] = find('job');
  assert.deepEqual([job.connection, query.connection], [1, 2]);
  assert.deepEqual(find('status')[1].heldBy, ['zplPaperOut']);
  assert.deepEqual(
    [find('reply')[0], find('reply-sent')[0]].map(({ connection, job, result }) => [connection, job, result]),
    [
      [2, query.job, 'sending'],
      [2, query.job, undefined],
    ]
  );
  const [printed] = find('printed');
  assert.equal(printed.job, job.job);
  assert.ok(printed.waited >= 0 && printed.id);
  assert.ok(events.indexOf(printed) > events.indexOf(find('reply')[0]));
});

test('every event of a job tells its connection, also when the first one is gone', async (t) => {
  const printer = await startPrinter(t);
  change(printer, { zplPaperOut: true });
  const sock = await connect(printer);
  sock.write(label('First', 600));
  await until(printer, 'queued');
  printer.timeline.clear();
  change(printer, { zplPaperOut: false });
  await until(printer, 'printed', 600);
  const printed = typesOf(printer.timeline.after(), 'rendered', 'printed');
  assert.ok(printed.length > 600);
  assert.ok(printed.every(({ connection }) => connection === 1));

  printer.timeline.clear();
  await printer.receive(label('Not over TCP'));
  const events = printer.timeline.after();
  assert.ok(events.length > 3);
  assert.ok(events.every((event) => !('connection' in event)));
});

test('the timeline has no label data and no values of settings, unless that is wanted', async (t) => {
  const printer = await startPrinter(t);
  const send = () => printer.receive(`${label('Secret')}! U1 setvar "wlan.password" "Secret"\r\nSecret`);
  await send();
  assert.doesNotMatch(JSON.stringify(printer.timeline.after()), /Secret/);
  assert.equal(
    typesOf(printer.timeline.after(), 'command').some(({ command }) => /wlan\.password/.test(command)),
    true
  );
  printer.timeline.keepsData = true;
  await send();
  assert.match(JSON.stringify(printer.timeline.after()), /Secret/);
});

test('the timeline forgets old events, but not their numbers', async (t) => {
  const printer = await startPrinter(t);
  for (let i = 0; i < 2500; i++) printer._trace('start-print');
  const events = printer.timeline.after();
  assert.equal(events.length, 1000);
  assert.equal(events.at(-1).seq, 2501); // started
  assert.deepEqual(
    printer.timeline.after(2499).map(({ seq }) => seq),
    [2500, 2501]
  );
  printer.timeline.clear();
  printer._trace('start-print');
  assert.deepEqual(
    printer.timeline.after().map(({ seq }) => seq),
    [2502]
  );
});

test('a reply that is not sent is not reported as one', async (t) => {
  const printer = await startPrinter(t, { tcpNoReply: true, disableHqes: true });
  const sock = await connect(printer);
  sock.write('~HI~HQES');
  await until(printer, 'reply');
  const [reply] = typesOf(printer.events, 'reply');
  assert.equal(reply.result, 'suppressed');
  assert.deepEqual(typesOf(printer.events, 'command').at(-1), {
    type: 'command',
    job: reply.job,
    command: '~HQES',
    answered: false,
  });
  assert.equal(typesOf(printer.events, 'reply-sent').length, 0);
});

/** Records a session with two clients, a pause, a label in two parts, a fault and connections that end. */
async function recordSession(t, configs) {
  const printer = await startPrinter(t, configs);
  await printer.receive('^XA^LH5,5^PW400^XZ! U1 setvar "print.tone" "20"\r\n^XA^DFR:F.ZPL^FO1,1^FN1^FS^XZ');
  const recorder = new Recorder(printer, { redacted: false });
  const [one, two] = [await connect(printer), await connect(printer)];
  one.write(`~HS${label('A')}~PP${label('B', 2)}`);
  await until(printer, 'reply');
  two.write('^XA^XFR:F.ZPL^FN1^FDC');
  await until(printer, 'received', 3); // with that of receive()
  two.write('^FS^XZ~HS');
  await until(printer, 'reply', 2);
  change(printer, { zplHeadOpen: true });
  one.write('~PS');
  await until(printer, 'job', 4);
  one.destroy();
  await until(printer, 'disconnected');
  change(printer, { zplHeadOpen: false });
  await until(printer, 'printed', 4);
  two.write('^XA^XFR:NONE.ZPL^FS^XZ! U1 getvar "print.tone"\r\n');
  await until(printer, 'reply', 3);
  await printer.receive('~HI');
  recorder.stop();
  return save(recorder);
}

test('a replay does the same with another printer', async (t) => {
  const recording = await recordSession(t);
  assert.equal(findRecordingProblem(recording), null);
  assert.equal(typesOf(recording.events, 'printed').length, 4);
  const result = await replay(recording, { render });
  assert.deepEqual(result.mismatch, null);
  assert.ok(result.match && result.events >= 10);
});

test('a replay drops the connection at the same byte', async (t) => {
  const printer = await startPrinter(t, { tcpDropAfter: 55 });
  const recorder = new Recorder(printer, { redacted: false });
  const sock = await connect(printer);
  sock.write(label('A') + label('B'));
  await until(printer, 'error');
  await until(printer, 'disconnected');
  await until(printer, 'printed');
  recorder.stop();
  const { events } = recorder;
  assert.equal(typesOf(events, 'dropped')[0].bytes, 55);
  assert.deepEqual((await replay(save(recorder), { render })).mismatch, null);
});

test('a replay finds the first difference, and can ignore images', async (t) => {
  const recording = await recordSession(t);
  const [first] = typesOf(recording.events, 'printed');
  const other = { render: async (zpl) => Buffer.from(`another image of ${zpl}`) };
  const { match, mismatch } = await replay(recording, other);
  assert.equal(match, false);
  assert.equal(mismatch.event, first.n);
  assert.equal(mismatch.expected.zpl, mismatch.actual.zpl);
  assert.notEqual(mismatch.expected.image, mismatch.actual.image);
  assert.equal((await replay(recording, { ...other, ignore: ['image'] })).match, true);

  // Recorded replies are what is expected, and never sent to the printer
  const [reply] = typesOf(recording.events, 'reply');
  reply.data = Buffer.from('~JA').toString('base64');
  const result = await replay(recording, { render });
  assert.deepEqual([result.mismatch.event, result.mismatch.expected.reply], [reply.n, '~JA']);
  assert.match(result.mismatch.actual.reply, /^\x02030/);
});

test('a replay runs the scenario, and takes the labels', async (t) => {
  const printer = await startPrinter(t, { labelSensor: true, simulateSpeed: true, height: '0.2' });
  const recorder = new Recorder(printer, { redacted: false });
  printer.runScenario({ version: 1, steps: [{ printed: 1, set: { zplPaperOut: true } }] });
  await printer.receive(`^XA^MMP^PR12^XZ${label('A')}${label('B')}`);
  await until(printer, 'status');
  assert.equal(printer.takeLabel(), null);
  printer.refill(5);
  change(printer, { zplPaperOut: false });
  await until(printer, 'printed', 2);
  recorder.stop();
  assert.deepEqual((await replay(save(recorder), { render })).mismatch, null);
});

test('a redacted recording has no data, and cannot be replayed', async (t) => {
  const printer = await startPrinter(t, { serialNumber: 'Secret' });
  await printer.receive('~DGR:SECRET.GRF,1,1,FF');
  const recorder = new Recorder(printer);
  await printer.receive(`${label('Secret')}! U1 setvar "wlan.password" "Secret"\r\n~HI Secret`);
  change(printer, { serialNumber: 'Secret 2' });
  const recording = save(recorder);
  assert.doesNotMatch(JSON.stringify(recording), /secret/i);
  assert.equal(typesOf(recording.events, 'printed').length, 1);
  assert.match(findRecordingProblem(recording), /has no label data/);
});

test('each part of a recording is checked before it is replayed', async (t) => {
  const printer = await startPrinter(t, { zplPaperOut: true });
  await printer.receive(label('A', 3));
  const recorder = new Recorder(printer, { redacted: false });
  await printer.receive('~HI');
  const recording = save(recorder);
  assert.equal(findRecordingProblem(recording), null);
  const isRefused = (changes) => assert.match(findRecordingProblem({ ...recording, ...changes }), /damaged/);

  const [waiting] = recording.waiting;
  const badLabels = [
    null,
    {},
    { copies: 1e12 },
    { copies: '3' },
    { printed: 3 },
    { pauseEvery: 'x' },
    { perSerial: 0 },
  ];
  for (const changes of badLabels) isRefused({ waiting: [changes && { ...waiting, parts: undefined, ...changes }] });
  for (const changes of badLabels.slice(2)) isRefused({ waiting: [{ ...waiting, ...changes }] });
  for (const media of [null, 'x', { ...waiting.media, printWidth: 'x' }, { ...waiting.media, speed: 0 }]) {
    isRefused({ waiting: [{ ...waiting, media }] });
  }

  const { memory } = recording;
  isRefused({ memory: null });
  for (const changes of [
    { prefixes: { current: { CC: '', CT: '~', CD: ',' }, saved: memory.prefixes.saved } },
    { prefixes: {} },
    { sgd: { 'media.printmode': 5 } },
    { odometer: { labels: 'x', inches: 0 } },
    { labelCount: -1 },
    { active: 'x' },
    { active: { size: null } },
    { active: { cancelled: { ...waiting, copies: 1e12 } } },
  ]) {
    isRefused({ memory: { ...memory, ...changes } });
  }

  isRefused({ settings: { ...recording.settings, density: {} } });
  isRefused({ files: [{ zpl: 'x' }] });
  for (const event of [
    { type: 'status' },
    { type: 'error' },
    { type: 'reply', data: 5 },
    { type: 'settings', changes: { tcpDelay: [] } },
    { type: 'roll', labels: 'x' },
  ]) {
    isRefused({ events: [{ n: 1, at: 0, ...event }] });
  }
});

test('events with names that every object has are ignored', async (t) => {
  const printer = await startPrinter(t);
  const recorder = new Recorder(printer, { redacted: false });
  const recording = save(recorder);
  recording.events = ['constructor', 'toString', '__proto__'].map((type, i) => ({ n: i + 1, at: 0, type }));
  assert.equal(findRecordingProblem(recording), null);
  assert.deepEqual(await replay(recording, { render }), { match: true, mismatch: null, events: 0 });
});

test('what cannot be replayed is refused with a reason', async (t) => {
  const printer = await startPrinter(t);
  const recorder = new Recorder(printer, { redacted: false });
  await printer.receive('~HI');
  const recording = save(recorder);
  const problemWith = (changes) => findRecordingProblem({ ...recording, ...changes });
  assert.equal(problemWith({}), null);
  assert.match(findRecordingProblem(null), /not a recording/);
  assert.match(findRecordingProblem({ version: 1 }), /not a recording/);
  assert.match(problemWith({ version: 2 }), /version 2/);
  assert.match(problemWith({ events: 'x' }), /damaged/);
  assert.match(problemWith({ events: [{ n: 1, at: -1, type: 'started' }] }), /Event 1/);
  assert.match(problemWith({ events: [{ n: 1, at: 0, type: 'received' }] }), /Event 1/);
  const file = { drive: 'E', name: 'LOGO', extension: 'GRF', size: 9 };
  assert.match(problemWith({ files: [file] }), /E:LOGO\.GRF/);
});

test('a replay uses no port and changes no other printer', async (t) => {
  const recording = await recordSession(t);
  const printer = await startPrinter(t);
  const before = JSON.stringify([printer.configs, printer.memory, printer.status]);
  const listen = t.mock.method(net.Server.prototype, 'listen', () => assert.fail('A port was opened'));
  recording.settings.path = '/somewhere';
  recording.settings.saveLabels = true;
  assert.equal((await replay(recording, { render })).match, true);
  assert.equal(listen.mock.callCount(), 0);
  assert.equal(JSON.stringify([printer.configs, printer.memory, printer.status]), before);
});

test('a replay starts with the labels that wait', async (t) => {
  const printer = await startPrinter(t, { zplPaperOut: true });
  await printer.receive(label('Waits', 2));
  const recorder = new Recorder(printer, { redacted: false });
  change(printer, { zplPaperOut: false });
  await until(printer, 'printed', 2);
  recorder.stop();
  assert.equal(typesOf(recorder.events, 'printed').length, 2);
  assert.deepEqual((await replay(save(recorder), { render })).mismatch, null);
});

test('a recording ends before it is too large', async (t) => {
  const printer = await startPrinter(t);
  const recorder = new Recorder(printer);
  for (let i = 0; i < 20001; i++) printer._trace('start-print');
  assert.deepEqual([recorder.summary.full, recorder.summary.running, recorder.events.length], [true, false, 20000]);
});

/** Records with a clock that only moves when it is told to. snapshot() is the recording until then. */
function recordWithClock(configs) {
  const clock = new ManualClock();
  const printer = new VirtualPrinter({ ...defaults, ...configs }, { clock, render });
  printer.printed = [];
  printer.on('label', ({ zpl }) => printer.printed.push(zpl));
  printer.update();
  const recorder = new Recorder(printer, { redacted: false });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  };
  return { printer, advance: (ms) => clock.advance(ms, settle), snapshot: () => save(recorder) };
}

/** Replays with a printer that prints another label after the first one it receives. */
async function replayWithExtraLabel(t, recording, options) {
  const { receive } = VirtualPrinter.prototype;
  const { mock } = t.mock.method(VirtualPrinter.prototype, 'receive', function (data, onResponse) {
    return receive.call(this, mock.callCount() ? data : data + label('Extra'), onResponse);
  });
  const result = await replay(recording, { render, ...options });
  mock.restore();
  return result;
}

test('a label that is printed twice is found, also right before the end of a recording', async (t) => {
  for (const duration of [0, 50, 100, 101, 250]) {
    const { printer, advance, snapshot } = recordWithClock();
    await printer.receive(label('One'));
    await advance(duration);
    const recording = snapshot();
    assert.deepEqual(await replay(recording, { render }), { match: true, mismatch: null, events: 1 });
    for (const ignore of [[], ['image'], ['status']]) {
      const { match, mismatch } = await replayWithExtraLabel(t, recording, { ignore });
      assert.deepEqual([match, mismatch.type, mismatch.expected, mismatch.event], [false, 'printed', null, null]);
      assert.equal('image' in mismatch.actual, !ignore.includes('image'));
      assert.match(mismatch.actual.zpl, /^[0-9a-f]{16}$/);
    }
  }

  const { printer, advance, snapshot } = recordWithClock();
  await advance(5000);
  await printer.receive(label('Late'));
  await advance(20);
  assert.equal((await replayWithExtraLabel(t, snapshot())).mismatch.type, 'printed');
});

test('a label that was not finished when the recording ended is no difference, but another one is', async (t) => {
  for (const [duration, matches] of [
    [980, true], // the timers of a real printer are not that exact
    [500, true], // finished after the end
    [1200, true],
  ]) {
    const { printer, advance, snapshot } = recordWithClock({ simulateSpeed: true, height: '4' });
    await printer.receive(label('One'));
    await advance(duration);
    const recording = snapshot();
    assert.equal(typesOf(recording.events, 'printed').length, duration > 1000 ? 1 : 0);
    assert.equal((await replay(recording, { render })).match, matches);
  }

  // At the end, one of two labels is finished, and the replay has two more
  const { printer, advance, snapshot } = recordWithClock({ simulateSpeed: true, height: '1' });
  await printer.receive(label('One', 2));
  await advance(300);
  const recording = snapshot();
  assert.equal((await replay(recording, { render })).match, true);
  const { mismatch } = await replayWithExtraLabel(t, recording);
  assert.deepEqual([mismatch.type, mismatch.at], ['printed', 750]);
});

test('data that had not been handled when the recording ended is no difference', async (t) => {
  const printer = await startPrinter(t);
  const recorder = new Recorder(printer, { redacted: false });
  (await connect(printer)).write(`~HI${label('One')}`);
  await until(printer, 'received');
  recorder.stop();
  assert.equal(typesOf(recorder.events, 'job').length, 0);
  assert.deepEqual((await replay(save(recorder), { render })).mismatch, null);
});

test('a connection that is only reset after the end of the recording is no difference, but another one is', async (t) => {
  const printer = await startPrinter(t, { zplPaperOut: true, maxPendingBytes: 60 });
  await printer.receive(label('Waits'));
  const sock = await connect(printer);
  await until(printer, 'connected');
  const recorder = new Recorder(printer, { redacted: false });
  sock.write(label('Too long for the rest'));
  await until(printer, 'received', 2);
  recorder.stop();
  assert.deepEqual(typesOf(recorder.events, 'dropped', 'job'), []);
  const recording = save(recorder);
  assert.deepEqual((await replay(recording, { render })).mismatch, null);

  await until(printer, 'dropped');
  const later = structuredClone(recording);
  later.duration += 5000; // so it should have been told
  assert.equal((await replay(later, { render })).mismatch.type, 'dropped');
});

test('the replay of a label with ^FC prints the time of the recording', async (t) => {
  const printer = new VirtualPrinter({ ...defaults, width: '2', height: '1' });
  t.after(() => printer.remove());
  await printer.receive(label('warm up'));
  const recorder = new Recorder(printer, { redacted: false });
  for (let i = 0; i < 3; i++) await printer.receive('^XA^FO9,9^A0N,30^FC%^FD%Y-%m-%d %H:%M^FS^XZ');
  recorder.stop();
  const recording = save(recorder);
  assert.deepEqual((await replay(recording)).mismatch, null);
  recording.time -= 3600 * 1000;
  assert.equal((await replay(recording)).mismatch.type, 'printed');
});

test('a cancelled scenario is cancelled in a replay too', async () => {
  const steps = [
    { after: 200, set: { zplHeadOpen: true } },
    { after: 200, set: { zplPaperOut: true } },
  ];
  // [when it is cancelled, which faults it has set then]
  for (const [at, faults] of [
    [30, []],
    [300, ['zplHeadOpen']],
    [500, ['zplPaperOut', 'zplHeadOpen']],
  ]) {
    const { printer, advance, snapshot } = recordWithClock();
    printer.runScenario({ version: 1, steps });
    await advance(at);
    printer.cancelScenario();
    printer.cancelScenario(); // changes nothing any more
    await advance(1000);
    await printer.receive(label('Test'));
    assert.deepEqual(printer.heldBy, faults);
    assert.equal(printer.printed.length, faults.length ? 0 : 1);
    const recording = snapshot();
    const cancelled = typesOf(recording.events, 'scenario-cancelled').map((event) => event.at);
    assert.deepEqual(cancelled, at < 400 ? [at] : []); // after the last step, there is nothing to cancel
    assert.deepEqual((await replay(recording, { render })).mismatch, null);
  }
});

test('a scenario that replaces another one does so in a replay, also after a cancellation', async () => {
  const scenario = (key, after) => ({ version: 1, steps: [{ after, set: { [key]: true } }] });
  for (const isCancelled of [false, true]) {
    const { printer, advance, snapshot } = recordWithClock();
    printer.runScenario(scenario('zplHeadOpen', 200));
    await advance(100);
    if (isCancelled) printer.cancelScenario();
    printer.runScenario(scenario('zplPaperOut', 300));
    await advance(1000);
    await printer.receive(label('Test'));
    assert.deepEqual(printer.heldBy, ['zplPaperOut']);
    const recording = snapshot();
    assert.deepEqual((await replay(recording, { render })).mismatch, null);
    if (isCancelled) continue;
    // This is what earlier versions have recorded
    assert.equal(typesOf(recording.events, 'scenario-cancelled').length, 0);
  }
});

test('a replay puts in the same roll, also a used one', async () => {
  const { printer, advance, snapshot } = recordWithClock();
  printer.refill(5, 1);
  await printer.receive(label('Test', 2));
  await advance(500);
  assert.deepEqual(printer.status, { waiting: 1, heldBy: ['labelsLeft'], labelsLeft: 0 });
  const recording = snapshot();
  assert.deepEqual((await replay(recording, { render })).mismatch, null);
  delete recording.events.find(({ type }) => type === 'roll').left; // earlier versions have not recorded it
  assert.equal((await replay(recording, { render })).match, false);
});
