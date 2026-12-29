/**
 * What a label sets for the labels after it too, until other ZPL does or the printer is switched off: its home, shift,
 * orientation, mirroring and reversal, the character set, the defaults of its fields, and the letters of fonts. Zebra tells so about each
 * of these commands.
 *
 * A label is rendered by itself, so the ones that it needs are written into it.
 */
const { DOTS, followUnit } = require('./units');

const MAX_TOP = 120; // dots. A larger ^LT is ignored

const numbers = (values) => values.map((value) => (value === '' ? value : Number(value)));
const areNumbers = (values) => values.every((value) => /^(?:[+-]?(?:\d+\.?\d*|\.\d+))?$/.test(value));
const letter = (allowed) => (values) => (allowed.includes(values[0]) && values[0] ? [values[0]] : null);

// Lengths are written in dots, because the unit (^MU) of another label can differ
const inDots = (values, unit) => values.map((value) => (value === '' ? value : Math.round(value * unit.dots)));

/**
 * By command: the values at the start, what the label calls it, and read(values, before, unit), which returns the new
 * values, or null when they do not count.
 */
const COMMANDS = {
  LH: {
    start: '0,0',
    name: 'label home',
    read: ([x, y = ''], before, unit) =>
      areNumbers([x, y]) && x + y
        ? inDots(numbers([x, y]), unit).map((value, i) => (value === '' ? before[i] : value))
        : null,
  },
  LS: {
    start: '0',
    name: 'label shift',
    read: ([x], _, unit) => (x && areNumbers([x]) ? inDots([Number(x)], unit) : null),
  },
  LT: {
    start: '0',
    name: 'label top',
    read: ([y], _, unit) => {
      const [dots] = y && areNumbers([y]) ? inDots([Number(y)], unit) : [];
      return Math.abs(dots) <= MAX_TOP ? [dots] : null;
    },
  },
  JM: { start: 'A', name: 'density of the dots (^JM)', read: letter('AB') },
  PO: { start: 'N', name: 'print orientation', read: letter('NI') },
  PM: { start: 'N', name: 'mirror image', read: letter('NY') },
  LR: { start: 'N', name: 'label reverse print', read: letter('NY') },
  CI: {
    start: '0',
    name: 'character set',
    // With the characters that it replaces
    read: (values) => (Number(values[0]) <= 36 && values.every((value) => /^\d+$/.test(value)) ? values : null),
  },
  FW: {
    start: 'N,',
    name: 'field orientation',
    read: ([turn, side = ''], before) => {
      const isRight = /^[NRIB]?$/.test(turn) && /^[012]?$/.test(side) && turn + side;
      return isRight ? [turn || before[0], side || before[1]] : null;
    },
  },
  CF: {
    start: 'A,9,5',
    name: 'default font',
    // With only a height or a width, the other one is in proportion. Without both, the last ones count
    read: ([font, height = '', width = ''], before, unit) => {
      if (!/^[A-Z0-9]?$/.test(font) || !areNumbers([height, width]) || !(font + height + width)) return null;
      const size = height + width ? inDots(numbers([height, width]), unit) : before.slice(1);
      return [font || before[0], ...size];
    },
  },
  BY: {
    start: '2,3,10',
    name: 'barcode default',
    read: ([module, ratio = '', height = ''], before, unit) => {
      if (!areNumbers([module, ratio, height]) || !(module + ratio + height)) return null;
      const [dots, rows] = inDots(numbers([module, height]), unit);
      return [dots, ratio, rows].map((value, i) => (value === '' ? before[i] : value));
    },
  },
};
const EXPRESSION = /\^(LH|LS|LT|JM|PO|PM|LR|CI|FW|CF|BY|CW|MU|FS)([^^~]*)/gi;

/**
 * The defaults after a format: { LH: '100,100', CWT: ',E:LOGO.TTF', ... } with only those that differ from the start.
 * before: those before it. changes: what to tell about a format that only has settings. unit: that of ^MU before it, if
 * it is only a part of a format, and afterField whether ^FS was before it: then ^JM does not count.
 */
function readDefaults(format, before, density, { unit = DOTS, afterField = false } = {}) {
  const after = { ...before };
  const changes = [];
  for (const [, name, parameters] of format.matchAll(EXPRESSION)) {
    const code = name.toUpperCase();
    const values = parameters.split(',').map((value) => value.trim().toUpperCase());
    if (code === 'MU') {
      unit = followUnit(parameters, density, unit);
      continue;
    }
    if (code === 'FS') afterField = true;
    if (code === 'FS' || (code === 'JM' && afterField)) continue;
    if (code === 'CW') {
      const [letter, path] = values;
      if (!/^[A-Z0-9]$/.test(letter) || !path || after[code + letter] === `,${path}`) continue;
      after[code + letter] = `,${path}`;
      changes.push({ command: `^CW${parameters.trim()}`, message: `Font ${letter} is now ${path}` });
      continue;
    }
    const { start, name: what, read } = COMMANDS[code];
    const value = read(values, (after[code] ?? start).split(','), unit)?.join(',');
    if (value === undefined || value === (after[code] ?? start)) continue;
    if (value === start) delete after[code];
    else after[code] = value;
    changes.push({ command: `^${code}${parameters.trim()}`, message: `The ${what} is now ${value.replace(/,$/, '')}` });
  }
  return { defaults: after, changes };
}

// The commands that a default counts for, by its command. Those without any count for the whole label
const CONTENT = 'F[DVN]|SN|G[BCDEFS]|XG|IM|IL|XF';
const USED_BY = {
  LH: `F[OT]|${CONTENT}`,
  LR: CONTENT,
  CI: 'F[DV]|SN|XF',
  FW: `A|B[^Y]|${CONTENT}`,
  CF: `A|${CONTENT}`,
  BY: 'B[^Y]|XF',
};

// Character sets that have ASCII in the same place as the first one, except for \
const IS_EXTENSION = /^(?:13|27|28|31|3[3-6])$/;

// Whether a label prints something else without this default: it can set all of it before it is used, or not use it
function needsDefault(zpl, code, defaults, density) {
  const [, font] = /^CW(.)/.exec(code) ?? [];
  if (font) return defaults.CF?.startsWith(font) || new RegExp(`\\^(?:A${font}|CF${font}|XF)`, 'i').test(zpl);
  if (code === 'CI' && IS_EXTENSION.test(defaults.CI) && !/[^\0-\x7f]|\\(?!&)/.test(zpl) && !/\^(?:FH|XF)/i.test(zpl))
    return false;
  const use = USED_BY[code] ? zpl.search(new RegExp(`\\^(?:${USED_BY[code]})`, 'i')) : zpl.length;
  if (use < 0) return false;
  const [as, without] = [defaults, {}].map((before) => readDefaults(zpl.slice(0, use), before, density).defaults[code]);
  return as !== without;
}

/** A label with the defaults that counted when it was sent, as far as it needs them to print the same. */
function addDefaults(zpl, defaults = {}, density) {
  const needed = Object.entries(defaults).filter(([code]) => needsDefault(zpl, code, defaults, density));
  const commands = needed.map(([code, value]) => `^${code}${value}`);
  return commands.length ? zpl.replace(/\^XA/i, `$&${commands.join('')}`) : zpl;
}

/** Whether a value from a file is one of readDefaults(). */
const isDefaults = (value) =>
  typeof value === 'object' &&
  value !== null &&
  Object.entries(value).every(
    ([code, text]) =>
      typeof text === 'string' &&
      (/^CW[A-Z0-9]$/.test(code)
        ? /^,[^^~,]+$/.test(text)
        : Object.hasOwn(COMMANDS, code) && /^[A-Z0-9,.-]*$/.test(text))
  );

module.exports = { MAX_TOP, addDefaults, isDefaults, readDefaults };
