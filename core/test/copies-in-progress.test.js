// A copy that waits or is on its way out while something else happens: a refused label, ~JA, a recording that starts, another mode
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ManualClock, Recorder, VirtualPrinter, defaults, replay } = require('..');
const { findRecordingProblem } = require('../recording-problem');

const label = (text, copies = 1, settings = '') =>
  `^XA${settings}^FO50,50^A0N,50,50^FD${text}^FS${copies > 1 ? `^PQ${copies}` : ''}^XZ`;
const textOf = (zpl) => /\^FD(.*?)\^FS/.exec(zpl)[1];
const render = async (zpl) => Buffer.from(`image of ${zpl}`);
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};
const APPLICATOR = '^XA^MMA^PR2^XZ';

/** A printer that needs half a second for a label, with a clock that only moves with advance(). */
function create(configs, options) {
  const clock = new ManualClock(1000);
  const settings = { ...defaults, simulateSpeed: true, labelSensor: true, height: '1', ...configs };
  const printer = new VirtualPrinter(settings, { clock, render, ...options });
  const events = [];
  const labels = [];
  printer.on('trace', (event) => events.push(event));
  printer.on('label', (printed) => labels.push(printed));
  printer.update();
  return {
    printer,
    events,
    labels,
    printed: () => labels.map(({ zpl }) => textOf(zpl)),
    advance: (ms) => clock.advance(ms, settle),
    change(changes) {
      Object.assign(printer.configs, changes);
      printer.update();
    },
    async ask(command) {
      let answer = '';
      await printer.receive(command, (reply) => (answer += reply));
      return answer;
    },
    async record() {
      await settle();
      const recorder = new Recorder(printer, { redacted: false });
      return () => JSON.parse(JSON.stringify(recorder.recording));
    },
  };
}

const LIMITS = [{ maxWaitingLabels: 1 }, { maxPendingBytes: label('ONE').length }];

test('a refused label does not release the one that waits for a start signal', async () => {
  for (const limit of LIMITS) {
    const { printer, printed, advance, record } = create({ simulateSpeed: false, ...limit });
    const recording = await record();
    await printer.receive('^XA^MMA^XZ');
    assert.equal(await printer.receive(label('ONE')), 0);
    assert.equal(await printer.receive(label('TWO', 1, '^MMT^PR9^PW200')), 1);
    await advance(300);
    assert.deepEqual([printed(), printer.status.waiting, printer.heldBy], [[], 1, ['noStartSignal']]);
    assert.equal(printer.startPrint(), null);
    assert.match(printer.startPrint(), /No label waits/);
    await advance(300);
    assert.deepEqual([printed(), printer.status], [['ONE'], { waiting: 0, heldBy: [] }]);

    // Nothing of what it has set counts for the next one
    await printer.receive(label('SIX'));
    assert.deepEqual(printer.heldBy, ['noStartSignal']);
    assert.deepEqual([printer.memory.media.printWidth, printer.memory.sgd['media.speed']], [null, '4']);
    assert.equal((await replay(recording(), { render })).mismatch, null);
  }
});

test('each label keeps the mode that was set when it was accepted', async () => {
  const { printer, printed, advance } = create();
  await printer.receive(label('applied', 2, '^MMA') + label('torn', 1, '^MMT') + label('peeled', 2, '^MMP'));
  await printer.receive('^XA^MMT^XZ'); // for later ones
  await advance(1000);
  assert.deepEqual([printed(), printer.heldBy], [[], ['noStartSignal']]);
  assert.equal(printer.startPrint(), null);
  await advance(1000);
  assert.deepEqual([printed(), printer.heldBy], [['applied'], ['noStartSignal']]);
  assert.equal(printer.startPrint(), null);
  await advance(5000); // the one that is torn off waits for nobody
  assert.deepEqual([printed().slice(2), printer.heldBy], [['torn', 'peeled'], ['labelNotTaken']]);
  assert.equal(printer.takeLabel(), null);
  await advance(1000);
  assert.deepEqual([printed().length, printer.heldBy], [5, ['labelNotTaken']]); // the last one too
  assert.equal(printer.takeLabel(), null);
  assert.deepEqual(printer.status, { waiting: 0, heldBy: [] });
});

test('another mode during the feed of a label that peels off does not change that it must be taken', async () => {
  const { printer, printed, advance } = create();
  await printer.receive(label('peeled', 2, '^MMP^PR2'));
  await advance(100);
  await printer.receive('^XA^MMT^XZ');
  await advance(5000);
  assert.deepEqual([printed(), printer.heldBy], [['peeled'], ['labelNotTaken']]);
});

test('the last label that peels off must be taken, whatever the mode of the next one is', async () => {
  for (const [mode, isLater] of [
    ['^MMT', false],
    ['^MMT', true],
    ['^MMC', false],
    ['^MMA', true],
  ]) {
    for (const copies of [1, 2]) {
      const { printer, labels, printed, advance, ask, record } = create();
      const recording = await record();
      await printer.receive(label('peeled', copies, '^MMP^PR2'));
      if (copies === 2) {
        await advance(5000);
        assert.equal(printer.takeLabel(), null);
      }
      await advance(75);
      if (isLater) await advance(5000);
      await printer.receive(label('next', 1, mode));
      await advance(5000);
      const last = labels.at(-1).id;
      assert.deepEqual(printed(), Array(copies).fill('peeled'));
      assert.deepEqual(printer.status, { waiting: 1, heldBy: ['labelNotTaken'], presented: last });
      assert.equal((await ask('~HS')).split(',')[18], '1');
      assert.match(printer.takeLabel('stale'), /Another label is presented/);
      assert.match(printer.startPrint(), /No label waits/);

      assert.equal(printer.takeLabel(last), null);
      assert.equal(printer.takeLabel(last), 'No label is presented');
      if (mode === '^MMA') assert.equal(printer.startPrint(), null);
      await advance(5000);
      assert.deepEqual([printed().at(-1), printer.status], ['next', { waiting: 0, heldBy: [] }]);
      assert.equal((await replay(recording(), { render })).mismatch, null);
    }
  }
});

test('a presented label stays until it is taken, also after another mode or ~JA', async () => {
  const { printer, labels, advance, change } = create({ simulateSpeed: false });
  await printer.receive(label('peeled', 1, '^MMP'));
  const [{ id }] = labels;
  for (const zpl of ['^XA^MMT^XZ', '^XA^MMA^XZ', '! U1 setvar "media.printmode" "cutter"\r\n', `${label('no')}~JA`]) {
    await printer.receive(zpl);
    await advance(1000);
    assert.deepEqual(printer.status, { waiting: 0, heldBy: ['labelNotTaken'], presented: id }, zpl);
  }
  change({ labelSensor: false });
  assert.deepEqual([printer.status, printer.takeLabel(id)], [{ waiting: 0, heldBy: [] }, 'No label is presented']);
  change({ labelSensor: true });
  assert.equal(printer.takeLabel(id), null);
  await printer.receive(label('torn', 1, '^MMT'));
  assert.deepEqual([labels.length, printer.status], [2, { waiting: 0, heldBy: [] }]);
});

test('a label keeps its mode over a restart', async () => {
  const { printer } = create();
  await printer.receive(label('applied', 2, '^MMA'));
  const { waitingLabels } = printer;
  assert.deepEqual(create({}, { waiting: waitingLabels }).printer.heldBy, ['noStartSignal']);
  delete waitingLabels[0].media.mode; // of an older version
  assert.deepEqual(create({}, { waiting: waitingLabels }).printer.heldBy, []);
});

test('only labels that come out count for the odometer, with the length that they had', async () => {
  const failing = async (zpl) => {
    if (zpl.includes('BAD')) throw new Error('No image');
    return Buffer.from(zpl);
  };
  const { printer, ask, advance, change } = create({ labelsLeft: 9, labelSensor: false }, { render: failing });
  const counters = async () => [printer.memory.odometer, printer.configs.labelsLeft];
  await printer.receive(label('BAD'));
  await advance(5000);
  assert.deepEqual(await counters(), [{ labels: 0, inches: 0 }, 9]);
  const unused = await ask('~HQOD');
  await printer.receive(label('one') + label('BAD', 2) + label('two'));
  await advance(5000);
  assert.deepEqual(await counters(), [{ labels: 2, inches: 2 }, 7]);
  assert.equal(await ask('! U1 getvar "odometer.total_label_count"\r\n'), '"2"');
  assert.notEqual(await ask('~HQOD'), unused);

  await printer.receive(label('three', 3, '^PR2'));
  await advance(100);
  await printer.receive('~JA');
  change({ height: '3' }); // the one that has started is as long as before
  await advance(5000);
  assert.deepEqual(await counters(), [{ labels: 3, inches: 3 }, 6]);
});

test('a label counts without a display, and also if it cannot be saved', async () => {
  for (const configs of [{}, { saveLabels: true, filetype: '1', path: `${__filename}/none` }]) {
    const { printer, advance } = create({ simulateSpeed: false, labelSensor: false, ...configs }, { display: false });
    let errors = 0;
    printer.on('save-error', () => errors++);
    await printer.receive(label('one', 2));
    await advance(10);
    assert.deepEqual([printer.memory.odometer.labels, errors], [2, configs.saveLabels ? 2 : 0]);
  }
});

test('the times of a label are all of the same clock, whatever the clock of the computer says', async (t) => {
  for (const offset of [-7, 7, 3600000]) {
    const computer = t.mock.method(Date, 'now', () => 1000 + offset);
    const { printer, labels, events, advance } = create({ labelSensor: false });
    await printer.receive(label('one', 3, '^PR2'));
    await advance(5000);
    assert.deepEqual(
      labels.map(({ queued, started, finished }) => [queued, started, finished]),
      [
        [1000, 1000, 1500],
        [1000, 1500, 2000],
        [1000, 2000, 2500],
      ]
    );
    assert.deepEqual(
      events.filter(({ type }) => type === 'printed').map(({ took }) => took),
      [500, 500, 500]
    );
    computer.mock.restore();
  }
});

/** Replays with a printer that also prints EXTRA after what it receives last. */
async function replayWithExtra(t, recording, options) {
  const { receive } = VirtualPrinter.prototype;
  const last = recording.events.filter(({ type }) => type === 'received').length;
  const { mock } = t.mock.method(VirtualPrinter.prototype, 'receive', function (data, onResponse) {
    const isLast = mock.callCount() === last - 1;
    return receive.call(this, isLast ? data + label('EXTRA') : data, onResponse);
  });
  const result = await replay(recording, { render, ...options });
  mock.restore();
  return result;
}

const withoutProgress = (recording) => {
  // As an older version has recorded it
  const { labelCount, lastStatus, hasStartSignal, active, ...memory } = recording.memory;
  return { ...recording, memory, events: recording.events.filter(({ type }) => type !== 'cancelled') };
};

test('after ~JA has cancelled labels that nothing had started, no other one may come out', async (t) => {
  for (const duration of [50, 210]) {
    const { printer, advance, change, record } = create({ simulateSpeed: false, zplPrinterPaused: true });
    const snapshot = await record();
    await printer.receive(label('OLD'));
    await printer.receive('~JA');
    change({ zplPrinterPaused: false });
    await printer.receive('^XA^PR4^XZ');
    await advance(duration);
    for (const recording of [snapshot(), withoutProgress(snapshot())]) {
      assert.equal((await replay(recording, { render })).mismatch, null);
      for (const ignore of [[], ['image'], ['status']]) {
        const { match, mismatch } = await replayWithExtra(t, recording, { ignore });
        assert.deepEqual(
          [match, mismatch?.type, mismatch?.expected],
          [false, 'printed', null],
          `${duration} ${ignore}`
        );
      }
    }
  }
});

test('the copy that ~JA does not stop may come out after the recording, and only that one', async (t) => {
  const { printer, advance, record, events } = create({ labelSensor: false });
  const snapshot = await record();
  await printer.receive(label('OLD', 3, '^PR2'));
  await advance(700); // the second one is on its way out
  await printer.receive('~JA');
  await advance(50);
  assert.deepEqual(
    events.filter(({ type }) => type === 'cancelled'),
    [{ type: 'cancelled', copies: 1, active: { label: 1, copy: 2 } }]
  );
  const recording = snapshot();
  assert.equal((await replay(recording, { render })).mismatch, null);
  assert.equal((await replay(withoutProgress(recording), { render })).mismatch, null);
  assert.equal((await replayWithExtra(t, recording)).mismatch?.type, 'printed');
});

test('a recording can start at any point of a copy for an applicator', async () => {
  const starts = {
    async waiting() {},
    async 'after the signal, during a fault'({ printer, change }) {
      assert.equal(printer.startPrint(), null);
      change({ zplHeadOpen: true }); // in the same turn, so that nothing has started yet
    },
    async 'during the feed'({ printer, advance }) {
      assert.equal(printer.startPrint(), null);
      await advance(200);
    },
    async 'during the feed, with another signal'({ printer, advance, change }) {
      assert.equal(printer.startPrint(), null);
      await advance(200);
      assert.equal(printer.startPrint(), null);
      change({ simulateSpeed: false, density: '12' }); // too late for this one
    },
    async 'during the feed, after ~JA'({ printer, advance }) {
      assert.equal(printer.startPrint(), null);
      await advance(200);
      await printer.receive('~JA');
    },
    async 'right after a copy'({ printer, advance }) {
      assert.equal(printer.startPrint(), null);
      await advance(500);
    },
  };
  for (const [name, start] of Object.entries(starts)) {
    const session = create();
    const { printer, printed, advance, change, record } = session;
    await printer.receive(`${APPLICATOR}${label('A', 2)}${label('B')}`);
    await start(session);
    const before = printed().length;
    const snapshot = await record();
    await advance(100);
    if (printer.configs.zplHeadOpen) change({ zplHeadOpen: false });
    await advance(1000);
    await printer.receive('~HS');
    printer.startPrint();
    await advance(1000);
    const recording = snapshot();
    assert.equal(findRecordingProblem(recording), null, name);
    assert.ok(printed().length > before, name);
    assert.equal(recording.events.filter(({ type }) => type === 'printed').length, printed().length - before, name);
    assert.deepEqual((await replay(recording, { render })).mismatch, null, name);
    // A print that is missing is still found
    const more = structuredClone(recording);
    const last = more.events.findLast(({ type }) => type === 'printed');
    more.events.push({ ...last, at: more.duration, n: more.events.length + 1 });
    assert.equal((await replay(more, { render })).mismatch?.type, 'printed', name);
  }
});

test('a recording that starts between the copies of a label has the same times in a replay', async () => {
  // The image is there already, so the time of the next one that is rendered is not for it
  const { printer, advance, record } = create({ labelSensor: false });
  await printer.receive(label('A', 3, '^PR2') + label('B'));
  await advance(600);
  const snapshot = await record();
  await advance(3000);
  const recording = snapshot();
  assert.equal(recording.events.filter(({ type }) => type === 'rendered').length, 1);
  const seen = [];
  const result = await replay(recording, { render: async (zpl) => (seen.push(textOf(zpl)), render(zpl)) });
  assert.deepEqual([result.mismatch, seen], [null, ['A', 'B']]);
});

test('a copy that could not be rendered is not rendered again in a replay', async () => {
  const failing = async () => {
    throw new Error('No image');
  };
  const { printer, advance, record } = create({ labelSensor: false }, { render: failing });
  await printer.receive(label('A', 1, '^PR2'));
  await advance(200);
  const snapshot = await record();
  await advance(1000);
  assert.equal((await replay(snapshot(), { render: failing })).mismatch, null);
});

test('a recording whose copy in progress is damaged is refused', async () => {
  const { printer, advance, record } = create({ labelSensor: false });
  await printer.receive(label('A', 1, '^PR2'));
  await advance(200);
  const recording = (await record())();
  const { active } = recording.memory;
  assert.equal(findRecordingProblem(recording), null);
  for (const changes of [
    { waiting: [] },
    { waiting: [{}] },
    { memory: { ...recording.memory, active: { ...active, cancelled: { parts: 'x' } } } },
  ]) {
    assert.match(findRecordingProblem({ ...recording, ...changes }), /damaged/);
  }
});

test('a barcode that is left out is told once, also when a recording starts in between', async () => {
  // As render() does it
  const omitting = async (zpl, settings, { onOmitted }) => {
    if (zpl.includes('BAD')) onOmitted({ number: 0, message: 'A barcode is not printed' });
    return render(zpl);
  };
  const { printer, events, advance, record, printed } = create({}, { render: omitting });
  const errors = () => events.filter(({ type }) => type === 'error');
  const fromStart = await record();
  await printer.receive(label('BAD', 2) + label('BAD 2'));
  await advance(200);
  assert.deepEqual(
    errors().map(({ label, copy, message }) => [label, copy, message]),
    [[1, 1, 'A barcode is not printed']]
  );
  const early = fromStart(); // the copy is on its way
  const fromMiddle = await record();
  await advance(2000);
  assert.deepEqual([printed(), errors().length], [['BAD', 'BAD', 'BAD 2'], 2]);
  for (const recording of [early, fromStart(), fromMiddle()]) {
    assert.deepEqual((await replay(recording, { render: omitting })).mismatch, null);
  }
});
