// Print speed, rolls, the label sensor and fault scenarios, with a clock that only moves when a test says so
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ManualClock, VirtualPrinter, defaults, findProblem } = require('..');
const { PrintQueue } = require('../print-queue');

const IMAGE = Buffer.from('image');
const label = (text, copies = 1, commands = '') => `^XA${commands}^FO9,9^FD${text}^FS^PQ${copies}^XZ`;

function create(configs, options) {
  const clock = new ManualClock();
  let renders = 0;
  const render = async () => {
    renders++;
    return IMAGE;
  };
  const printer = new VirtualPrinter({ ...defaults, ...configs }, { clock, render, ...options });
  printer.printed = [];
  printer.on('label', ({ id, zpl, queued, started }) => {
    printer.printed.push({ id, text: /\^(?:FD|SN)(.*?)[,^]/.exec(zpl)[1], queued, started, at: clock.now() });
  });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  };
  return {
    printer,
    clock,
    settle,
    advance: (ms) => clock.advance(ms, settle),
    texts: () => printer.printed.map(({ text }) => text),
    times: () => printer.printed.map(({ at }) => at),
    renders: () => renders,
    change: (changes) => {
      Object.assign(printer.configs, changes);
      printer.update();
    },
    async reply(command) {
      let text = '';
      await printer.receive(command, (response) => (text += response));
      return text;
    },
  };
}

test('without simulated speed, labels print at once', async () => {
  const { printer, times } = create();
  await printer.receive(label('a', 3));
  assert.deepEqual(times(), [0, 0, 0]);
});

test('each copy takes its length at the print speed, also when it is rendered only once', async () => {
  const { printer, advance, times, renders, reply } = create({ simulateSpeed: true, height: '6' });
  await printer.receive(label('a', 3, '^PR6')); // does not wait for the labels
  await advance(999);
  assert.deepEqual(times(), []);
  assert.deepEqual(printer.status, { waiting: 3, heldBy: [] });
  assert.equal((await reply('~HS')).split(',')[19], '00000003'); // answers meanwhile
  await advance(2001);
  assert.deepEqual(times(), [1000, 2000, 3000]);
  assert.equal(renders(), 1);
  assert.deepEqual(
    printer.printed.map(({ queued, started }) => [queued, started]),
    [
      [0, 0],
      [0, 1000],
      [0, 2000],
    ]
  );
});

test('a speed counts for the labels that are sent after it, and the length of the label for the time', async () => {
  const { printer, advance, times } = create({ simulateSpeed: true, sizeFromZpl: true, height: '6' });
  printer.receive(label('a', 1, '^PRA') + label('b') + label('c', 1, '^PR3^LL609') + label('d', 1, '^PR99'));
  await advance(60000);
  assert.deepEqual(
    times().map((ms) => Math.round(ms / 100)),
    [30, 60, 70, 80]
  );
});

test('a label that has started is finished, whatever stops the printer', async () => {
  const { printer, advance, texts, change, settle } = create({ simulateSpeed: true, height: '4' });
  printer.receive(label('a', 5));
  await advance(500);
  change({ zplHeadOpen: true });
  await advance(9999);
  assert.deepEqual(texts(), ['a']);
  assert.equal(printer.status.waiting, 4);
  change({ zplHeadOpen: false });
  await advance(500);
  await printer.receive('~JA');
  await advance(9999);
  assert.deepEqual(texts(), ['a', 'a']);
  assert.equal(printer.status.waiting, 0);

  printer.receive(label('b', 2));
  await settle();
  printer.remove();
  await advance(9999);
  await printer.printing;
  assert.deepEqual(texts(), ['a', 'a']);
});

for (const simulateSpeed of [false, true]) {
  test(`a roll runs out after its last label (simulated speed: ${simulateSpeed})`, async () => {
    const { printer, advance, reply, change } = create({ simulateSpeed });
    printer.refill(7);
    await printer.receive('~HI~HS');
    await printer.check(label('a'));
    printer.receive(label('a', 10));
    await advance(60000);
    assert.equal(printer.printed.length, 7);
    assert.deepEqual(printer.status, { waiting: 3, heldBy: ['labelsLeft'], labelsLeft: 0 });
    assert.equal((await reply('~HS')).split(',')[1], '1');
    assert.match(await reply('~HQES'), /ERRORS: {9}1 00000000 00000001/);
    assert.equal(printer.configs.zplPaperOut, false);

    change({ zplHeadOpen: true });
    printer.refill(); // the same size as before
    await advance(60000);
    assert.deepEqual(printer.status, { waiting: 3, heldBy: ['zplHeadOpen'], labelsLeft: 7 });
    change({ zplHeadOpen: false });
    await advance(60000);
    assert.equal(printer.printed.length, 10);
    assert.equal(printer.status.labelsLeft, 4);
    printer.refill(null);
    assert.deepEqual(printer.status, { waiting: 0, heldBy: [] });
  });
}

test('cancelled labels and those that cannot be rendered use no paper', async () => {
  const render = async (zpl) => {
    if (zpl.includes('bad')) throw new Error('bad');
    return IMAGE;
  };
  const { printer } = create({ zplPaperOut: true }, { render });
  printer.refill(1);
  await printer.receive(label('a') + '~JA');
  Object.assign(printer.configs, { zplPaperOut: false });
  await printer.receive(label('bad'));
  assert.equal(printer.status.labelsLeft, 1);
  await printer.receive(label('b'));
  assert.deepEqual(printer.status, { waiting: 0, heldBy: ['labelsLeft'], labelsLeft: 0 });
});

test('the rest of a roll and of a batch are the same after a restart', async () => {
  const one = create();
  one.printer.refill(2);
  await one.printer.receive('^XA^FO9,9^SN001,1,Y^FS^PQ4^XZ');
  const two = create({ ...one.printer.configs }, { waiting: one.printer.waitingLabels });
  two.printer.update();
  await two.settle();
  assert.deepEqual(two.printer.status, { waiting: 2, heldBy: ['labelsLeft'], labelsLeft: 0 });
  two.printer.refill();
  await two.settle();
  assert.deepEqual([...one.texts(), ...two.texts()], ['001', '002', '003', '004']);
});

test('after peeling off a label, the next one waits until it is taken', async () => {
  const { printer, reply, change, settle } = create({ labelSensor: true });
  await printer.receive(label('torn off'));
  printer.printed = [];
  await printer.receive(label('a', 3, '^MMP'));
  const [first] = printer.printed;
  assert.equal(printer.printed.length, 1);
  assert.deepEqual(printer.status, { waiting: 2, heldBy: ['labelNotTaken'], presented: first.id });
  const status = (await reply('~HS')).split(',');
  assert.deepEqual([status[16], status[18]], ['1', '1']); // peel off, a label waits

  assert.match(printer.takeLabel('other'), /Another label is presented/);
  assert.equal(printer.takeLabel(first.id), null);
  assert.equal(printer.takeLabel(first.id), 'No label is presented'); // already taken
  await settle();
  assert.equal(printer.printed.length, 2);

  // An answer for the label before it does not release this one
  assert.match(printer.takeLabel(first.id), /Another label is presented/);
  change({ zplHeadOpen: true });
  assert.equal(printer.takeLabel(), null);
  await settle();
  assert.deepEqual(printer.status, { waiting: 1, heldBy: ['zplHeadOpen'] });
  await printer.receive('~JA');
  change({ zplHeadOpen: false });
  await printer.receive(label('b'));
  assert.equal(printer.printed.length, 3);
  assert.equal(printer.status.presented, printer.printed[2].id);
  await printer.receive(label('c', 1, '^MMT')); // also waits for the label before it
  assert.equal(printer.printed.length, 3);
  assert.equal(printer.takeLabel(printer.printed[2].id), null);
  await settle();
  assert.equal(printer.printed.length, 4);
  assert.deepEqual(printer.status, { waiting: 0, heldBy: [] });
});

test('an applicator starts one label with each signal', async () => {
  const { printer, settle, reply } = create({ labelSensor: true });
  assert.equal(printer.startPrint(), 'No label waits for a start signal');
  await printer.receive('^XA^MMA^XZ');
  assert.equal(printer.startPrint(), 'No label waits for a start signal'); // too early
  await printer.receive(label('a', 2));
  assert.deepEqual(printer.status, { waiting: 2, heldBy: ['noStartSignal'] });
  assert.equal((await reply('~HS')).split(',')[16], '4');
  assert.equal(printer.startPrint(), null);
  assert.equal(printer.startPrint(), 'No label waits for a start signal'); // twice for the same label
  await settle();
  assert.deepEqual([printer.printed.length, printer.status.waiting], [1, 1]);
  assert.equal(printer.startPrint(), null);
  await printer.receive('~JA'); // the signal goes with the label
  await printer.receive(label('b'));
  assert.deepEqual(printer.status, { waiting: 1, heldBy: ['noStartSignal'] });
});

test('the print mode does not matter without the sensor', async () => {
  const { printer } = create();
  await printer.receive(label('a', 2, '^MMP') + label('b', 2, '^MMA'));
  assert.equal(printer.printed.length, 4);
  assert.deepEqual(printer.status, { waiting: 0, heldBy: [] });
});

const HEAD_OPEN = {
  version: 1,
  steps: [
    { printed: 3, set: { zplHeadOpen: true } },
    { after: 2000, set: { zplHeadOpen: false } },
  ],
};

test('a scenario sets and clears a fault at an exact point', async () => {
  const { printer, advance, texts, times } = create({ simulateSpeed: true, height: '4' });
  for (let run = 0; run < 2; run++) {
    printer.printed = [];
    const start = run * 100000;
    printer.runScenario(HEAD_OPEN);
    await printer.receive([1, 2, 3, 4, 5].map((n) => label(n)).join(''));
    await advance(3000);
    assert.deepEqual(texts(), ['1', '2', '3']);
    assert.deepEqual(printer.status, { waiting: 2, heldBy: ['zplHeadOpen'] });
    assert.equal(printer.scenario.summary.state, 'running');
    await advance(97000);
    assert.deepEqual(texts(), ['1', '2', '3', '4', '5']);
    assert.deepEqual(
      times().map((ms) => ms - start),
      [1000, 2000, 3000, 6000, 7000]
    );
    assert.deepEqual(
      printer.scenario.summary.steps.map(({ doneAt }) => new Date(doneAt) - start),
      [3000, 5000]
    );
    assert.equal(printer.scenario.summary.state, 'done');
  }
});

test('a scenario works without simulated speed, can be cancelled, and leaves other printers alone', async () => {
  const [one, two] = [create(), create()];
  one.printer.runScenario(HEAD_OPEN);
  await Promise.all([one, two].map(({ printer }) => printer.receive(label('a', 5))));
  assert.deepEqual([one.printer.printed.length, two.printer.printed.length], [3, 5]);
  one.printer.scenario.cancel();
  await one.advance(5000);
  assert.equal(one.printer.printed.length, 3);
  assert.deepEqual(
    one.printer.scenario.summary.steps.map(({ doneAt }) => doneAt),
    ['1970-01-01T00:00:00.000Z', null]
  );
  assert.equal(one.printer.scenario.summary.state, 'cancelled');
  assert.deepEqual(one.printer.status.heldBy, ['zplHeadOpen']); // still there
});

test('a fault that the user clears does not stop the scenario', async () => {
  const { printer, change, advance } = create();
  printer.runScenario(HEAD_OPEN);
  await printer.receive(label('a', 4));
  change({ zplHeadOpen: false });
  await printer.printing;
  assert.equal(printer.printed.length, 4);
  await advance(2000);
  assert.equal(printer.scenario.summary.state, 'done');
});

test('wrong scenarios are refused with the reason', () => {
  const step = (values) => ({ version: 1, steps: [{ printed: 1, set: { zplPaperOut: true } }, values] });
  for (const [scenario, problem] of [
    [null, /must be an object/],
    [{ version: 2, steps: [] }, /"version" must be 1/],
    [{ version: 1, steps: [] }, /1 to 100 steps/],
    [step(null), /^Step 2: it must be an object/],
    [step({ set: { zplPaperOut: true } }), /one of "printed" and "after"/],
    [step({ printed: 1, after: 1, set: { zplPaperOut: true } }), /one of "printed" and "after"/],
    [step({ printed: 0, set: { zplPaperOut: true } }), /"printed" must be a whole number from 1/],
    [step({ after: 1.5, set: { zplPaperOut: true } }), /"after" must be a whole number from 0/],
    [step({ after: 1 }), /"set" must have/],
    [step({ after: 1, set: {} }), /"set" must have/],
    [step({ after: 1, set: { port: 1 } }), /"port" is not a fault/],
    [step({ after: 1, set: { zplPaperOut: 'yes' } }), /must be true or false/],
    [step({ after: 1, set: { tcpDelay: 60001 } }), /"tcpDelay" must be/],
    [step({ after: 1, run: 'x', set: { zplPaperOut: true } }), /there is no "run"/],
  ]) {
    assert.match(findProblem(scenario), problem);
  }
  assert.equal(findProblem(HEAD_OPEN), null);
  assert.equal(findProblem(step({ after: 0, set: { tcpNoReply: true, tcpDropAfter: 5 } })), null);
});

const APPLICATOR = { simulateSpeed: true, labelSensor: true, height: '4' }; // a second for each label
const HELD = { heldBy: ['noStartSignal'] };
const NO_LABEL_WAITS = 'No label waits for a start signal';

test('a start signal during a feed does not count for a label that comes later', async () => {
  const { printer, advance, texts } = create(APPLICATOR);
  await printer.receive(`^XA^MMA^XZ${label('ONE')}`);
  assert.equal(printer.startPrint(), null);
  await advance(250);
  assert.deepEqual(printer.status, { waiting: 1, heldBy: [] });
  assert.equal(printer.startPrint(), NO_LABEL_WAITS);
  await advance(1000);
  assert.deepEqual(texts(), ['ONE']);

  await printer.receive(label('TWO'));
  await advance(1250);
  assert.deepEqual(printer.status, { waiting: 1, ...HELD });
  assert.equal(printer.startPrint(), null);
  await advance(5000);
  assert.deepEqual(texts(), ['ONE', 'TWO']);
});

test('a start signal during a feed is for the next copy, and only one is', async () => {
  const { printer, advance, texts } = create(APPLICATOR);
  await printer.receive(`^XA^MMA^XZ${label('A', 2)}${label('B')}`);
  assert.equal(printer.startPrint(), null);
  await advance(250);
  for (const [fed, printed] of [
    ['A', []],
    ['A', ['A']],
  ]) {
    assert.deepEqual(texts(), printed, `while ${fed} is fed`);
    assert.equal(printer.startPrint(), null); // for the one after it
    assert.equal(printer.startPrint(), NO_LABEL_WAITS);
    await advance(1000);
  }
  assert.deepEqual([texts(), printer.status], [['A', 'A'], { waiting: 1, heldBy: [] }]);
  assert.equal(printer.startPrint(), NO_LABEL_WAITS); // the last one is fed
  await advance(5000);
  assert.deepEqual(texts(), ['A', 'A', 'B']);
});

test('cancelling takes back a start signal, and the copy that is fed is finished', async () => {
  const { printer, advance, texts } = create(APPLICATOR);
  await printer.receive(`^XA^MMA^XZ${label('A', 3)}`);
  assert.equal(printer.startPrint(), null);
  await advance(250);
  assert.equal(printer.startPrint(), null); // for the second copy
  await printer.receive('~JA');
  assert.deepEqual([printer.status, printer.pendingBytes], [{ waiting: 0, heldBy: [] }, 0]);
  assert.equal(printer.startPrint(), NO_LABEL_WAITS);

  // One that comes during the feed needs a signal of its own, and can have it already
  await printer.receive(label('B') + label('C'));
  assert.deepEqual(printer.status, { waiting: 2, ...HELD });
  await advance(2000);
  assert.deepEqual([texts(), printer.status], [['A'], { waiting: 2, ...HELD }]);
  assert.equal(printer.startPrint(), null);
  await advance(3000);
  assert.deepEqual([texts(), printer.status], [['A', 'B'], { waiting: 1, ...HELD }]);
});

test('a fault during a feed holds the next copy, and keeps its start signal', async () => {
  const { printer, advance, change, texts } = create(APPLICATOR);
  await printer.receive(`^XA^MMA^XZ${label('A', 2)}`);
  printer.startPrint();
  await advance(250);
  printer.startPrint();
  change({ zplHeadOpen: true });
  await advance(3000);
  assert.deepEqual([texts(), printer.status], [['A'], { waiting: 1, heldBy: ['zplHeadOpen'] }]);
  change({ zplHeadOpen: false });
  await advance(3000);
  assert.deepEqual([texts(), printer.status], [['A', 'A'], { waiting: 0, heldBy: [] }]);
});

test('serial numbers, paper and what is saved go on together with each copy', async () => {
  const { printer, advance } = create({ simulateSpeed: true, height: '4' });
  const zpl = '^XA^FO9,9^SN007,1,Y^FS^PQ3^XZ';
  printer.refill(2);
  await printer.receive(zpl);
  const states = [];
  for (const ms of [0, 500, 500, 500, 500, 500]) {
    await advance(ms);
    const { waiting, labelsLeft } = printer.status;
    states.push([printer.printed.length, waiting, labelsLeft, printer.waitingLabels[0].printed, printer.pendingBytes]);
  }
  assert.deepEqual(states, [
    [0, 3, 2, 0, zpl.length],
    [0, 3, 2, 0, zpl.length], // a copy that is on its way out is printed again after a restart
    [1, 2, 1, 1, zpl.length],
    [1, 2, 1, 1, zpl.length],
    [2, 1, 0, 2, zpl.length],
    [2, 1, 0, 2, zpl.length],
  ]);

  const next = create({ simulateSpeed: true, height: '4', labelsLeft: 1 }, { waiting: printer.waitingLabels });
  assert.deepEqual([next.printer.status.waiting, next.printer.pendingBytes], [1, zpl.length]);
  next.printer.update();
  await next.advance(2000);
  assert.deepEqual(next.texts(), ['009']);
  assert.deepEqual([next.printer.waitingLabels, next.printer.pendingBytes], [[], 0]);
});

test('a copy that cannot be rendered is over, without paper', async () => {
  let renders = 0;
  const render = async () => {
    if (++renders === 1) throw new Error('No image');
    return IMAGE;
  };
  const { printer, advance, texts } = create(APPLICATOR, { render });
  const errors = [];
  printer.on('render-error', ({ message }) => errors.push(message));
  printer.refill(5);
  await printer.receive(`^XA^MMA^XZ${label('A')}${label('B')}`);
  printer.startPrint();
  await advance(3000);
  assert.deepEqual(errors, ['No image']);
  assert.deepEqual([texts(), printer.status], [[], { waiting: 1, ...HELD, labelsLeft: 5 }]);
  assert.equal(printer.pendingBytes, label('B').length);
  printer.startPrint();
  await advance(3000);
  assert.deepEqual([texts(), printer.status], [['B'], { waiting: 0, heldBy: [], labelsLeft: 4 }]);
});

test('only one copy is active, and it is over once', () => {
  const queue = new PrintQueue([{ copies: 2, printed: 0, bytes: 10 }]);
  queue.add({ copies: 1, printed: 0, bytes: 5 });
  const [first, second] = queue.jobs;
  assert.deepEqual([queue.copies, queue.hasNext, queue.copiesLeft, queue.bytes], [3, true, 0, 15]);
  assert.equal(queue.begin(), first);
  assert.throws(() => queue.begin(), /being printed/);
  assert.equal(queue.finish(), true);
  queue.begin();
  assert.equal(queue.finish(), true);
  assert.deepEqual([queue.first, queue.copies, queue.bytes], [second, 1, 5]);
  queue.begin();
  assert.deepEqual([queue.copies, queue.hasNext, queue.copiesLeft], [1, false, 1]);
  assert.deepEqual(queue.cancel(), [second]);
  queue.add({ copies: 1, printed: 0, bytes: 7 });
  assert.deepEqual([queue.copies, queue.hasNext, queue.copiesLeft], [1, true, 0]);
  assert.equal(queue.finish(), false); // it was cancelled
  assert.deepEqual([queue.copies, queue.bytes, queue.active], [1, 7, null]);
});
