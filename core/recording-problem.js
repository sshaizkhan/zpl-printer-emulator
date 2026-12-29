/** Checks a recording before it is replayed. It comes from a file, so anything can be in it. */
const { isDefaults } = require('./label-defaults');
const { MAX_EVENTS, FORMAT, VERSION } = require('./recording');
const { findProblem } = require('./scenario');
const { isDots, isLabel, isWhole } = require('./waiting-labels');

const MAX_DURATION = 24 * 3600 * 1000;
const DAMAGED = 'The recording is damaged';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value) => Array.isArray(value) && value.every(isObject);
const isText = (value) => typeof value === 'string';
const isAmount = (value) => Number.isFinite(value) && value >= 0;
const isSimple = (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value);
const isOptional = (check) => (value) => value === undefined || check(value); // recordings of older versions have less
const isNullOr = (check) => (value) => value === undefined || value === null || check(value);

// Whether an object has values that pass these checks. Others are not looked at
const has = (checks) => (value) =>
  isObject(value) && Object.entries(checks).every(([key, check]) => check(value[key], value));

const isPrefix = (value) => isText(value) && /^[!-~]$/.test(value);
const arePrefixes = has({ CC: isPrefix, CT: isPrefix, CD: isPrefix });
const isSpeed = isNullOr((value) => value > 0 && Number.isFinite(value));
const isJob = (label) => isLabel(label) && isSpeed(label.media.speed);
const isSettings = (value) => isObject(value) && Object.values(value).every(isSimple);

const MEDIA = { printWidth: isDots, length: isDots, typeBefore: isNullOr(isText), paper: isNullOr(isText) };
const isSaved = has({
  ...MEDIA,
  defaults: isDefaults,
  values: (values) => isObject(values) && Object.values(values).every(isText),
});

const ZPL_SETTINGS = {
  media: isOptional(
    has({
      ...MEDIA,
      defaults: isOptional(isDefaults),
      saved: isNullOr(isSaved),
    })
  ),
  prefixes: isOptional(has({ current: arePrefixes, saved: arePrefixes })),
  sgd: isOptional((values) => isObject(values) && Object.values(values).every(isNullOr(isText))),
};

const isMemory = has({
  ...ZPL_SETTINGS,
  odometer: isOptional(has({ labels: isAmount, inches: isAmount })),
  lastLabel: isNullOr(isText),
  labelCount: isNullOr((value) => isWhole(value, 0)),
  lastStatus: isNullOr(isText),
  active: isNullOr(
    has({
      size: isOptional(has({ density: isSimple, unit: isSimple, width: isAmount, height: isAmount })),
      speed: isSpeed,
      elapsed: isNullOr(isAmount),
      left: isNullOr(Number.isFinite),
      cancelled: isNullOr(isJob),
    })
  ),
});

const EVENTS = {
  received: ({ data }) => isText(data),
  reply: ({ data }) => isText(data),
  settings: ({ changes }) => isSettings(changes),
  'zpl-settings': ({ settings }) => has(ZPL_SETTINGS)(settings),
  scenario: ({ scenario }) => !findProblem(scenario),
  status: ({ heldBy }) => Array.isArray(heldBy),
  error: ({ message }) => isText(message),
  roll: ({ labels, left }) => [labels, left].every(isNullOr(isAmount)),
};

/** Why a recording cannot be replayed, or null. */
function findRecordingProblem(recording) {
  if (!isObject(recording) || recording.format !== FORMAT) return 'This is not a recording of a printer';
  const { version, redacted, duration, time, settings, memory, files, waiting, connections = [], events } = recording;
  if (version !== VERSION) return `The recording has version ${version}, and only version ${VERSION} is supported`;
  if (redacted) return 'The recording has no label data, so it cannot be replayed. Record again with label data';
  const isComplete =
    isSettings(settings) &&
    isOptional(Number.isFinite)(time) &&
    isOptional(isMemory)(memory) &&
    isList(files) &&
    Array.isArray(waiting) &&
    waiting.every(isJob) &&
    isList(connections) && // missing in those of older versions
    connections.every(({ counted }) => isAmount(counted)) &&
    isList(events) &&
    events.length <= MAX_EVENTS &&
    isAmount(duration) &&
    duration <= MAX_DURATION;
  // The copy in progress belongs to a label that waits, or to a cancelled one
  if (!isComplete || (memory?.active && !memory.active.cancelled && !waiting.length)) return DAMAGED;
  if (!files.every(({ drive, name, extension }) => [drive, name, extension].every(isText))) return DAMAGED;
  const missing = files.filter(({ zpl }) => !isText(zpl));
  if (missing.length) {
    const names = missing.map(({ drive, name, extension }) => `${drive}:${name}.${extension}`);
    return `The recording has no content for these stored files: ${names.join(', ')}`;
  }
  let last = 0;
  for (const [i, event] of events.entries()) {
    const { n, at, type } = event;
    const isValid =
      n === i + 1 && at >= last && at <= duration && (!Object.hasOwn(EVENTS, type) || EVENTS[type](event));
    if (!isValid) return `Event ${i + 1} of the recording is damaged`;
    last = at;
  }
  return null;
}

module.exports = { findRecordingProblem };
