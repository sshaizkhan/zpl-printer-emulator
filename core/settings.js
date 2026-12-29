/** Checks the settings of a printer that come from outside, such as from the HTTP API or environment variables. */
const defaults = require('./defaults');
const { findProfile } = require('./profiles');
const { MAX_INCHES, UNITS_PER_INCH, labelSize } = require('./units');

const LIMITS = {
  tcpDelay: 60000, // ms
  tcpDropAfter: 100000000,
  maxPendingBytes: 100000000,
  maxWaitingLabels: 1000000,
  rollSize: 1000000,
};
const UNIT_NAMES = { 1: 'inches', 2: 'cm', 3: 'mm', 4: 'pixels' };

const OLD_NAMES = new Map([['hqesRibbonNearEnd', 'hqesNeedToCalibrateMedia']]);

/** Settings of an older version, or of a client that was made for it, with the names of today. */
const withNewNames = (settings) =>
  Object.fromEntries(Object.entries(settings).map(([key, value]) => [OLD_NAMES.get(key) ?? key, value]));

// A rule says what a value must be, and reads it: undefined if it is something else. Settings also come as text.
const isText = (value) => typeof value === 'string' || typeof value === 'number';
const whole = (min, max, read = Number) => ({
  expected: `a whole number between ${min} and ${max}`,
  read: (value) => (isText(value) && /^\d+$/.test(value) && value >= min && value <= max ? read(value) : undefined),
});
const oneOf = (values, expected) => ({ expected, read: (value) => values.find((known) => known === String(value)) });

const SWITCH = {
  expected: 'true or false',
  read: (value) => (['true', '1'].includes(String(value)) ? true : /^(?:false|0)$/.test(value) ? false : undefined),
};
const TEXT = { expected: 'text', read: (value) => (isText(value) ? String(value) : undefined) };
const LENGTH = {
  expected: 'a number above 0',
  read(value) {
    if (!isText(value) || !(Number(value) > 0 && Number(value) < Infinity)) return undefined;
    return typeof value === 'number' ? value : String(Number(value)); // clients read back what they have sent
  },
};
const RULES = {
  name: {
    expected: 'text that is not empty',
    read: (value) => (TEXT.read(value)?.trim() ? String(value) : undefined),
  },
  density: oneOf(['6', '8', '12', '24'], '6, 8, 12 or 24'),
  width: LENGTH,
  height: LENGTH,
  unit: oneOf(Object.keys(UNIT_NAMES), '1 (in), 2 (cm), 3 (mm) or 4 (pixels)'),
  port: whole(1, 65535, (value) => String(Number(value))),
  filetype: oneOf(['1', '2', '3'], '1 (PNG), 2 (PDF) or 3 (raw ZPL)'),
  path: { ...TEXT, read: (value) => (value === null ? null : TEXT.read(value)) },
  ...Object.fromEntries(Object.entries(LIMITS).map(([key, max]) => [key, whole(0, max)])),
};
const ruleOf = (key) => RULES[key] ?? (typeof defaults[key] === 'boolean' ? SWITCH : TEXT);

const isSame = (one, other) => String(one) === String(other); // 4 and "4" are

// accepted: a value that counts as valid whatever it is
function parse({ expected, read }, name, value, accepted) {
  const result = read(value);
  if (result === undefined && accepted !== undefined && isSame(value, accepted)) return accepted;
  if (result === undefined) throw new Error(`${name} must be ${expected}, not ${JSON.stringify(value)}`);
  return result;
}

/** A whole number from 0 to max. Throws if it is something else. */
const parseWhole = (name, value, max) => parse(whole(0, max), name, value);

/**
 * The changes as the printer needs them, with those of a profile, which count less than the others. Throws if one is
 * not valid, or if the size is not possible together with the settings that stay. Those with undefined are left out.
 * - nameOf: what a setting is called in the message
 * - accepted: settings whose values are valid, although an older version may have allowed more
 */
function parseSettings(changes, settings = {}, { nameOf = (key) => key, accepted = settings } = {}) {
  const given = Object.entries(changes).filter(([, value]) => value !== undefined);
  const { profile } = changes;
  if (profile !== undefined && !findProfile(profile) && !isSame(profile, accepted.profile))
    throw new Error(`There is no profile ${profile}`);
  const parsed = Object.fromEntries(
    given.map(([key, value]) => [key, parse(ruleOf(key), nameOf(key), value, accepted[key])])
  );
  const result = { ...findProfile(profile)?.settings, ...parsed };
  if (['width', 'height', 'unit'].some((key) => key in parsed)) checkSize({ ...settings, ...result }, accepted, nameOf);
  return result;
}

// Larger labels cannot be rendered, and are mostly a wrong unit
function checkSize(settings, accepted, nameOf) {
  const unit = UNIT_NAMES[settings.unit] ? settings.unit : '1'; // like labelSize()
  const size = labelSize(settings);
  const known = labelSize(accepted);
  if (isSame(size.width, known.width) && isSame(size.height, known.height)) return;
  for (const [side, max] of Object.entries(MAX_INCHES)) {
    if (size[side] > 0 && size[side] <= max) continue;
    const limit = Number((max * UNITS_PER_INCH[unit]).toFixed(2));
    throw new Error(
      `${nameOf(side)} must be above 0 and at most ${limit} ${UNIT_NAMES[unit]}, not ${settings[side]}. Is the unit right?`
    );
  }
}

module.exports = { LIMITS, parseSettings, parseWhole, withNewNames };
