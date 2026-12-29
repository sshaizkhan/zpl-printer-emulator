// When each copy is printed: the states of the engine, and the same session over each way into the printer
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ManualClock, Recorder, VirtualPrinter, defaults, replay } = require('..');
const { Capacity } = require('../capacity');
const { PrintEngine, STATES } = require('../print-engine');

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};

/** An engine whose copies are printed when a test says so, without ZPL, images or a clock. */
function createEngine(changes, mode = 'tear off') {
  const configs = { ...defaults, simulateSpeed: true, ...changes };
  const events = [];
  let finishCopy = null;
  const copies = {
    isSlow: true,
    print: (job) => new Promise((resolve) => (finishCopy = (id) => resolve(id === undefined ? `${job.name}` : id))),
  };
  const engine = new PrintEngine({
    configs,
    copies,
    capacity: new Capacity(configs, { countCopies: () => engine.queue.copies, countBytes: () => engine.queue.bytes }),
    getMode: () => mode,
    onPrinted: () => events.push('printed'),
    events: {
      emit: (name) => events.push(name),
      trace: (type) => type === 'status' || events.push(type),
      configChanged: () => {},
    },
  });
  return {
    engine,
    events,
    add(name, count = 1, more = {}) {
      engine.add({ name, copies: count, printed: 0, bytes: 10, ...more }, Promise.resolve([name]));
      engine.run();
    },
    set(settings) {
      Object.assign(configs, settings);
      engine.run();
    },
    async finish(id) {
      finishCopy(id);
      await settle();
    },
  };
}

test('a copy is printed at once, and one after the other', async () => {
  const { engine, add, finish } = createEngine();
  assert.equal(engine.state, STATES.idle);
  add('a', 2);
  assert.equal(engine.state, STATES.ready);
  await settle();
  assert.deepEqual([engine.state, engine.queue.copies], [STATES.printing, 2]);
  await finish();
  assert.deepEqual([engine.state, engine.queue.copies], [STATES.printing, 1]);
  await finish();
  assert.deepEqual([engine.state, engine.queue.copies, engine.queue.bytes], [STATES.idle, 0, 0]);
  assert.equal(engine.printing, null);
});

test('a fault holds the next copy, but not the one that is printed', async () => {
  const { engine, add, set, finish } = createEngine();
  add('a', 2);
  await settle();
  set({ zplPaperOut: true });
  assert.equal(engine.state, STATES.printing);
  await finish();
  assert.deepEqual([engine.state, engine.status], [STATES.held, { waiting: 1, heldBy: ['zplPaperOut'] }]);
  set({ zplPaperOut: false });
  assert.equal(engine.state, STATES.ready);
  await settle();
  assert.equal(engine.state, STATES.printing);
});

test('the end of a roll holds the next copy until there is a new one', async () => {
  const { engine, add, finish } = createEngine({ labelsLeft: 1 });
  add('a', 2);
  await settle();
  await finish();
  assert.deepEqual([engine.state, engine.heldBy], [STATES.held, ['labelsLeft']]);
  engine.refill(5, 5);
  await settle();
  await finish();
  assert.deepEqual(engine.status, { waiting: 0, heldBy: [], labelsLeft: 4 });
});

test('an applicator starts one copy with each signal, and a fault comes before it', async () => {
  const { engine, events, add, set, finish } = createEngine({ labelSensor: true }, 'applicator');
  assert.match(engine.start(), /No label waits/);
  add('a', 2);
  assert.equal(engine.state, STATES.awaitingSignal);
  set({ zplHeadOpen: true });
  assert.equal(engine.state, STATES.held);
  set({ zplHeadOpen: false });
  assert.equal(engine.state, STATES.awaitingSignal);
  assert.equal(engine.start(), null);
  await settle();
  assert.equal(engine.state, STATES.printing);
  await finish();
  assert.equal(engine.state, STATES.awaitingSignal);
  assert.equal(events.filter((event) => event === 'start-print').length, 1);
});

test('a presented label is printed, and holds the next copy until it is taken', async () => {
  const { engine, add, finish } = createEngine({ labelSensor: true }, 'peel off');
  add('a');
  add('b');
  await settle();
  await finish();
  assert.deepEqual([engine.state, engine.status.presented, engine.queue.copies], [STATES.awaitingRemoval, 'a', 1]);
  engine.cancel();
  assert.deepEqual([engine.state, engine.status.presented], [STATES.idle, 'a']); // ~JA does not take it
  add('c');
  assert.equal(engine.state, STATES.awaitingRemoval);
  assert.match(engine.take('b'), /Another label/);
  assert.equal(engine.take('a'), null);
  await settle();
  assert.equal(engine.state, STATES.printing);
});

test('a copy that failed is over, without paper and without a label to take', async () => {
  const { engine, events, add, finish } = createEngine({ labelSensor: true, labelsLeft: 3 }, 'peel off');
  add('a');
  add('b');
  await settle();
  await finish(null);
  assert.deepEqual([engine.state, engine.status.labelsLeft, engine.queue.copies], [STATES.printing, 3, 1]);
  assert.equal(events.includes('printed'), false);
});

test('cancelling takes every copy that has not started, and what comes later is another job', async () => {
  const { engine, add, finish } = createEngine({ labelsLeft: 9 });
  add('a', 3);
  await settle();
  engine.cancel();
  assert.deepEqual([engine.state, engine.queue.copies, engine.queue.bytes], [STATES.printing, 0, 0]);
  add('b', 2);
  await finish();
  assert.deepEqual([engine.state, engine.status.labelsLeft], [STATES.printing, 8]); // "a" used paper
  assert.deepEqual([engine.queue.copies, engine.queue.first.printed], [2, 0]);
});

test('a batch pauses the printer between its parts, but not at its end', async () => {
  const { engine, add, set, finish } = createEngine();
  add('a', 4, { pauseEvery: 2 });
  await settle();
  await finish();
  await finish();
  assert.deepEqual([engine.state, engine.heldBy], [STATES.held, ['zplPrinterPaused']]);
  set({ zplPrinterPaused: false });
  await settle();
  await finish();
  await finish();
  assert.deepEqual([engine.state, engine.heldBy], [STATES.idle, []]);
});

test('a large batch is one job', async () => {
  const { engine, add } = createEngine();
  add('a', 100000);
  assert.deepEqual([engine.queue.copies, engine.queue.jobs.length], [100000, 1]);
});

test('a removed printer prints and tells nothing any more', async () => {
  const { engine, events, add, finish } = createEngine();
  add('a', 3);
  await settle();
  engine.remove();
  const before = events.length;
  await finish();
  assert.deepEqual([events.length, engine.state], [before, STATES.printing]);
});

/** One end of a connection without a network, so that a manual clock decides when data arrives. */
class Line extends EventEmitter {
  remoteAddress = 'line';
  remotePort = 1;
  writable = true;
  write(data, done) {
    done?.();
  }
  end(data, done) {
    done?.();
    this.destroy();
  }
  destroy() {
    this.writable = false;
    this.emit('close');
  }
}

const render = async (zpl) => Buffer.from(`image of ${zpl}`);
const label = (text, copies) => `^XA^FO9,9^A0N,30^FD${text}^FS^PQ${copies}^XZ`;

// An applicator with a fault during a feed, a cancellation, and a signal that comes too late
async function runSession(send) {
  const clock = new ManualClock();
  const configs = { ...defaults, simulateSpeed: true, labelSensor: true, height: '4', keepTcpSocket: true };
  const printer = new VirtualPrinter(configs, { clock, render });
  const recorder = new Recorder(printer, { redacted: false });
  printer.tcp.server = { listening: true, close() {} };
  const results = [];
  printer.on('label', ({ zpl }) => results.push(/FD(.*?)\^/.exec(zpl)[1]));
  const deliver = send(printer);
  const print = async (zpl) => {
    deliver(zpl);
    await clock.advance(200, settle);
  };
  const change = (settings) => {
    Object.assign(configs, settings);
    printer.update();
  };
  const note = () => results.push(printer.engine.state);

  await print(`^XA^MMA^XZ${label('A', 3)}`);
  note();
  results.push(printer.startPrint());
  await clock.advance(300, settle);
  note();
  change({ zplHeadOpen: true });
  await clock.advance(2000, settle);
  note();
  change({ zplHeadOpen: false });
  results.push(printer.startPrint());
  await clock.advance(300, settle);
  await print('~JA');
  results.push(printer.startPrint());
  await print(label('B', 1));
  await clock.advance(2000, settle);
  note();
  results.push(printer.startPrint());
  await clock.advance(2000, settle);
  note();
  const recording = JSON.parse(JSON.stringify(recorder.recording));
  printer.remove();
  return { results, recording };
}

test('a session is the same over HTTP and TCP, and in the replay of both', async () => {
  const http = await runSession((printer) => (zpl) => printer.receive(zpl));
  const tcp = await runSession((printer) => {
    const line = new Line();
    printer.tcp.accept(line);
    return (zpl) => line.emit('data', Buffer.from(zpl));
  });
  assert.deepEqual(http.results, [
    STATES.awaitingSignal,
    null,
    STATES.printing,
    'A',
    STATES.held,
    null,
    'No label waits for a start signal',
    'A',
    STATES.awaitingSignal,
    null,
    'B',
    STATES.idle,
  ]);
  assert.deepEqual(tcp.results, http.results);
  for (const { recording } of [http, tcp]) {
    const { match, mismatch } = await replay(recording, { render });
    assert.equal(match, true, JSON.stringify(mismatch));
  }
});

test('at the end of the program the active copy comes out, and the others are saved', async () => {
  const { engine, events, add, finish } = createEngine();
  engine.copies.isSlow = false; // only then are they not saved anyway
  let hasPrepared;
  add('a', 3);
  engine.add({ name: 'b', copies: 1, printed: 0, bytes: 10 }, new Promise((resolve) => (hasPrepared = resolve)));
  await settle();
  assert.deepEqual(events, []);
  let isOver = false;
  const over = engine.finish().then(() => (isOver = true));
  hasPrepared(['b']);
  await settle();
  assert.deepEqual([events.splice(0).at(-1), isOver], ['waiting-changed', false]);
  await finish();
  await over;
  assert.deepEqual(events.splice(0), ['printed', 'waiting-changed']);
  assert.deepEqual([engine.state, engine.queue.copies], [STATES.ready, 3]);

  add('c'); // it came at the last moment
  await settle();
  assert.deepEqual([events, engine.queue.copies], [['waiting-changed'], 4]);
});

test('a printer without labels has nothing to save at the end', async () => {
  const { engine, events } = createEngine();
  await engine.finish();
  assert.deepEqual(events, []);
  const other = createEngine();
  other.add('a');
  await settle();
  other.events.length = 0;
  const over = other.engine.finish();
  await other.finish();
  await over;
  assert.deepEqual(other.events.at(-1), 'waiting-changed'); // there are none any more
  assert.equal(other.engine.queue.copies, 0);
});
