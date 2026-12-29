/**
 * Does with a new printer what was recorded with another one, and finds the first difference.
 *
 * The new printer has no port and no folder, and nothing is sent anywhere. Its clock only moves from one event to the
 * next, so a replay is faster than the recording, and always the same.
 */
const { EventEmitter } = require('events');
const { ManualClock } = require('./clock');
const defaults = require('./defaults');
const { VirtualPrinter } = require('./printer');
const { heldBy } = require('./faults');
const { FORMAT, MAX_EVENTS, Recorder, VERSION } = require('./recording');
const { render: renderHere } = require('./render');
const { findProblem } = require('./scenario');
const { SETTINGS } = require('./trace');

const MAX_DURATION = 24 * 3600 * 1000;
const LATE_MS = 1000; // timers of the real printer are not exact, so what is missing gets more time
const JITTER_MS = 100; // for the same reason, a replay can be so much ahead of the recording
const TICKS = 5; // turns of the event loop without anything to do, before the clock moves

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value) => Array.isArray(value) && value.every(isObject);
const isLabel = ({ parts, media }) =>
  Array.isArray(parts) && parts.length > 0 && parts.every((part) => typeof part === 'string') && isObject(media);
const bytesOf = (event) => Buffer.from(event.data, 'base64');

/** Why a recording cannot be replayed, or null. */
function findRecordingProblem(recording) {
  if (!isObject(recording) || recording.format !== FORMAT) return 'This is not a recording of a printer';
  const { version, redacted, duration, settings, files, waiting, events } = recording;
  if (version !== VERSION) return `The recording has version ${version}, and only version ${VERSION} is supported`;
  if (redacted) return 'The recording has no label data, so it cannot be replayed. Record again with label data';
  const isComplete =
    isObject(settings) && isList(files) && isList(waiting) && isList(events) && events.length <= MAX_EVENTS;
  if (!isComplete || !(duration >= 0 && duration <= MAX_DURATION)) return 'The recording is damaged';
  const active = recording.memory?.active;
  if (active?.cancelled ? !isLabel(active.cancelled) : active && !waiting.length) return 'The recording is damaged';
  if (!waiting.every(isLabel)) return 'The recording is damaged';
  const { connections = [] } = recording; // missing in those of older versions
  if (!isList(connections) || !connections.every(({ counted }) => counted >= 0)) return 'The recording is damaged';
  const missing = files.filter(({ zpl }) => typeof zpl !== 'string');
  if (missing.length) {
    const names = missing.map(({ drive, name, extension }) => `${drive}:${name}.${extension}`);
    return `The recording has no content for these stored files: ${names.join(', ')}`;
  }
  let last = 0;
  for (const [i, event] of events.entries()) {
    const isValid =
      event.n === i + 1 &&
      event.at >= last &&
      event.at <= duration &&
      (!['received', 'reply'].includes(event.type) || typeof event.data === 'string') &&
      (event.type !== 'settings' || isObject(event.changes)) &&
      (event.type !== 'scenario' || !findProblem(event.scenario));
    if (!isValid) return `Event ${i + 1} of the recording is damaged`;
    last = event.at;
  }
  return null;
}

/** The end of a TCP connection that the printer sees. */
class Line extends EventEmitter {
  constructor() {
    super();
    Object.assign(this, { remoteAddress: 'replay', remotePort: 0, writable: true, destroyed: false });
  }

  write(data, done) {
    setImmediate(done);
  }

  end(data, done) {
    this.writable = false;
    if (done) setImmediate(done);
  }

  destroy() {
    if (this.destroyed) return;
    this.writable = false;
    this.destroyed = true;
    setImmediate(() => this.emit('close'));
  }

  resetAndDestroy() {
    this.destroy();
  }
}

const listener = () => ({ listening: true, close() {} });

// The address of a client differs each time
const withoutClient = (message) => message.replace(/^The connection from \S+ was/, 'The connection was');

// What is compared: which events belong together, and what of them must be the same. The order only counts within a
// group, because it is chance whether a label is finished before another client gets its reply.
const OUTPUTS = {
  reply: ({ connection, data, result }) => [
    `reply ${connection ?? ''}`,
    { result, reply: Buffer.from(data, 'base64').toString('utf8') },
  ],
  printed: ({ zpl, image, width, height }) => ['labels', { zpl, image, width, height }],
  error: ({ message }) => ['errors', { message: withoutClient(message) }],
  // Older versions counted what a full printer loses in another way. The labels tell what was lost
  dropped: ({ connection, bytes, reason }) => [
    `dropped ${connection}`,
    { reason, ...(reason !== 'full' && { bytes }) },
  ],
  status: ({ waiting, heldBy, labelsLeft, full }) => ['status', { waiting, heldBy, labelsLeft, full }],
};

// What clients can react to
const isProgress = ({ type }) => type === 'job' || Object.hasOwn(OUTPUTS, type);

function outputsOf(events, ignore) {
  const groups = new Map();
  for (const event of events) {
    if (!OUTPUTS[event.type] || ignore.includes(event.type)) continue;
    const [name, value] = OUTPUTS[event.type](event);
    if (ignore.includes('image')) delete value.image;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ event, value: JSON.parse(JSON.stringify(value)) });
  }
  return groups;
}

/**
 * The copies that were not over when the recording ended. has() and take() get an event of the replay, which has the
 * same numbers for labels.
 */
class Unprinted {
  constructor({ waiting, memory, events }) {
    this.labels = new Map(); // the copies { from, to } that are left, by the number of the label
    for (const { label, copies, printed } of waiting) this.labels.set(label, { from: printed + 1, to: copies });
    const { active } = memory;
    if (active?.cancelled) this._add(active.cancelled.label, active.cancelled.printed + 1);
    if (active?.isOut || active?.hasFailed) this.take(this._activeOf(active, waiting));
    for (const event of events) {
      if (event.type === 'queued') this.labels.set(event.label, { from: 1, to: event.copies });
      if (event.type === 'printed' || event.type === 'error') this.take(event);
      if (event.type === 'cancelled') {
        this.labels.clear();
        if (event.active) this._add(event.active.label, event.active.copy);
      }
    }
  }

  _activeOf({ cancelled }, [first]) {
    const { label, printed } = cancelled ?? first;
    return { label, copy: printed + 1 };
  }

  _add(label, copy) {
    this.labels.set(label, { from: copy, to: copy });
  }

  has({ label, copy }) {
    const left = this.labels.get(label);
    return !!left && copy >= left.from && copy <= left.to;
  }

  /** The copy is over. Returns whether it was still to come. */
  take(event) {
    if (!this.has(event)) return false;
    this.labels.get(event.label).from = event.copy + 1;
    return true;
  }
}

/**
 * The same for a recording of an older version, which does not tell which copy was being printed at a ~JA. They are
 * only counted. One is left if there is a sign of it: it was rendered and not printed yet, or nothing held the printer.
 */
class UnprintedCount {
  constructor({ settings, waiting, events }) {
    this.copies = waiting.reduce((sum, label) => sum + label.copies - label.printed, 0);
    let isHeld = heldBy(settings).length > 0;
    let isRendered = false;
    for (const event of events) {
      if (event.type === 'queued') this.copies += event.copies;
      if (event.type === 'status') isHeld = event.heldBy.length > 0;
      if (event.type === 'rendered') isRendered = !event.error;
      if (event.type === 'printed') {
        isRendered = false;
        this.copies = Math.max(this.copies - 1, 0);
      }
      if (event.type === 'command' && event.command === '~JA') {
        this.copies = isRendered || !isHeld ? Math.min(this.copies, 1) : 0;
      }
    }
  }

  take() {
    return this.copies-- > 0;
  }
}

// Whether it tells how far each copy was. Those of older versions do not
const hasProgress = ({ memory }) => typeof memory?.labelCount === 'number';

/**
 * The replay goes on for a bit after the end of the recording. So it finishes what the recording has not seen the end
 * of: a label that was still in the printer, or data whose job had not started. Returns a function that tells
 * whether an output that was not recorded belongs to that. Everything else would have been recorded. A status only
 * follows from other events, which are compared too.
 */
function findLateOutputs(recording) {
  const { events, duration } = recording;
  const jobs = events.filter(({ type }) => type === 'job').length; // the replay numbers them from 1
  const unprinted = hasProgress(recording) ? new Unprinted(recording) : new UnprintedCount(recording);
  return (event) => {
    const { type, at, job } = event;
    if (at <= duration - JITTER_MS) return false;
    if (type === 'status' || job > jobs) return true;
    if (type === 'printed') return unprinted.take(event);
    return type === 'error' && event.label !== undefined && unprinted.take(event); // it was not rendered yet
  };
}

// The first event that differs: { event, type, at, expected, actual }. expected or actual is null if there is none.
function findMismatch(recorded, replayed, isLate) {
  const mismatches = [];
  for (const name of new Set([...recorded.keys(), ...replayed.keys()])) {
    const [expected, actual] = [recorded, replayed].map((groups) => groups.get(name) ?? []);
    for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
      if (JSON.stringify(expected[i]?.value) === JSON.stringify(actual[i]?.value)) continue;
      const { event } = expected[i] ?? actual[i];
      if (!expected[i] && isLate(event)) continue;
      mismatches.push({
        event: expected[i] ? event.n : null,
        type: event.type,
        at: event.at,
        expected: expected[i]?.value ?? null,
        actual: actual[i]?.value ?? null,
      });
      break;
    }
  }
  return mismatches.sort((one, two) => one.at - two.at)[0] ?? null;
}

/**
 * Replay a recording that has no problem, see findRecordingProblem(). Resolves to { match, mismatch, events },
 * where events is how many were compared.
 *
 * - ignore: what may differ: "image", or a type of OUTPUTS such as "status". The IDs of labels always may.
 * - render: replaces render() from render.js
 */
async function replay(recording, { ignore = [], render = renderHere } = {}) {
  const { settings, memory, waiting, connections = [], files, events, duration } = recording;
  const clock = new ManualClock();
  const rendered = events.filter(({ type }) => type === 'rendered').map(({ at }) => at);
  let isPreparing = true;
  let working = 0;
  let lastWork = 0;

  const known = Object.entries(settings).filter(([key]) => SETTINGS.includes(key) || key === 'labelsLeft');
  const printer = new VirtualPrinter(
    { ...defaults, ...Object.fromEntries(known) },
    {
      clock,
      memory,
      waiting,
      files,
      // A label is ready when it was in the recording, so that the others wait as long
      async render(...args) {
        if (isPreparing) return render(...args);
        working++;
        let result;
        try {
          result = await render(...args);
        } finally {
          working--;
        }
        const left = (rendered.shift() ?? 0) - clock.now();
        if (left > 0) await new Promise((resolve) => clock.after(left, resolve));
        return result;
      },
    }
  );
  await printer.prepare();
  isPreparing = false;
  if (!hasProgress(recording)) printer.update(); // before it is recorded: what it reports first was known
  const recorder = new Recorder(printer, { redacted: false });
  if (hasProgress(recording)) printer.resume();
  let done = 0; // progress of the new printer
  printer.on('trace', (event) => {
    lastWork++;
    if (isProgress(event)) done++;
  });
  printer.tcp.server = listener();

  // Resolves once the printer only waits for the clock
  const settle = async () => {
    for (let idle = 0, before = -1; idle < TICKS; idle++) {
      await new Promise(setImmediate);
      if (working || before !== lastWork) idle = -1;
      before = lastWork;
    }
  };

  const lines = new Map(); // by the connection in the recording
  const numbers = new Map(); // the connection in the recording, by that of this printer
  const connect = (connection, { counted, isKept } = {}) => {
    const line = new Line();
    lines.set(connection, line);
    numbers.set(printer.tcp.accept(line, { counted, isKept }), connection);
    return line;
  };
  for (const { connection, ...state } of connections) connect(connection, state);
  const inputs = {
    started: () => (printer.tcp.server = listener()),
    stopped: () => printer.stop(),
    connected: ({ connection }) => connect(connection),
    received(event) {
      if (event.connection === undefined) printer.receive(bytesOf(event).toString('utf8'));
      else (lines.get(event.connection) ?? connect(event.connection)).emit('data', bytesOf(event));
    },
    disconnected: ({ connection }) => lines.get(connection)?.destroy(),
    settings({ by, changes }) {
      if (by !== 'user') return;
      for (const key of SETTINGS) if (Object.hasOwn(changes, key)) printer.configs[key] = changes[key];
      printer.update();
    },
    roll: ({ labels, left }) => printer.refill(labels, left),
    'label-taken': () => printer.takeLabel(),
    'start-print': () => printer.startPrint(),
    scenario: ({ scenario }) => printer.runScenario(scenario),
    'scenario-cancelled': () => printer.cancelScenario(),
  };

  // The timers of the real printer can also be a bit early. What a client did after a reply or a label must still
  // come after it.
  let progress = 0; // in the recording
  let isBehind = false; // for good: something is missing
  const catchUp = async () => {
    const wanted = progress;
    const end = clock.now() + LATE_MS;
    while (!isBehind && done < wanted) {
      if (clock.now() >= end) isBehind = true;
      else await clock.advance(1, settle);
    }
  };

  try {
    for (const event of events) {
      if (isProgress(event)) progress++;
      if (!inputs[event.type]) continue;
      await clock.advance(Math.max(event.at - clock.now(), 0), settle);
      await catchUp();
      inputs[event.type](event);
    }
    await clock.advance(Math.max(duration - clock.now(), 0) + LATE_MS, settle);
  } finally {
    recorder.stop();
    printer.remove();
  }

  const replayed = recorder.events.map((event) => ({ ...event, connection: numbers.get(event.connection) }));
  const recordedOutputs = outputsOf(events, ignore);
  const mismatch = findMismatch(recordedOutputs, outputsOf(replayed, ignore), findLateOutputs(recording));
  const compared = [...recordedOutputs.values()].reduce((sum, { length }) => sum + length, 0);
  return { match: !mismatch, mismatch, events: compared };
}

module.exports = { findRecordingProblem, replay };
