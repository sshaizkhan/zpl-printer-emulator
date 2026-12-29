/**
 * The settings that count for what comes after them, also on later labels: ^FW, ^LH, ^CF, ^BY, ^LR, ^CI, ^MU, ^PA, the
 * letters of ^CW as CWA, CWB, ..., and those of the whole label: its size, ^LS, ^LT, ^JM, ^PO and ^PM. Fields that move to another
 * place in the ZPL take along what they need, see edit.mjs. Lengths are in dots.
 */
import { dpi, followUnit } from '../units.js';

const LENGTHS = { LH: [0, 1], CF: [1, 2], BY: [0, 2], LS: [0], LT: [0], PW: [0], LL: [0] }; // the parameters that ^MU counts for
const FIRST_LETTER = /^(?:FW|LR|JM|PO|PM)$/;
const IN_LABEL = { MU: ['D', 1], PA: ['0', '0', '0', '0'] }; // only count until the end of a label

/** Whether ^MU counts for a command that lasts. */
export const hasLengths = ({ code }) => Object.hasOwn(LENGTHS, code);

export const defaultSettings = (density) => ({
  density,
  FW: ['N', '0'],
  LH: [0, 0],
  CF: ['A', 9, 0],
  BY: [2, 3, 10],
  LR: ['N'],
  CI: ['0'],
  ...IN_LABEL, // of ^MU, the unit and the conversion of dots
  LS: [0],
  LT: [0],
  JM: ['A'],
  PO: ['N'],
  PM: ['N'],
  PW: [null],
  LL: [null],
});

/** The settings at the start of the next label. */
export const afterLabel = (settings) => ({ ...settings, ...IN_LABEL });

/** The dots in one unit of ^MU. */
export const unitOf = ({ density, MU: [unit, conversion] }) => ({ D: conversion, M: density, I: dpi(density) })[unit];

/**
 * A length in the unit of a command, with few decimals. It is never more than the dots, because the size of a Data
 * Matrix is rounded up.
 */
export function inUnit(dots, unit) {
  const length = Math.round(dots);
  const tolerance = Math.min(length / 500, 0.4);
  const whole = Math.round(length / unit);
  if (Math.round(whole * unit) === length && Math.abs(whole * unit - length) <= tolerance) return whole;
  for (let decimals = 1; decimals < 4; decimals++) {
    const value = Number((length / unit).toFixed(decimals));
    const missing = length - value * unit;
    if (missing > -1e-6 && missing <= tolerance) return value;
  }
  return Math.floor((length / unit) * 10_000) / 10_000;
}

// The values of a command that replaces all of a setting, or null when it does not count
const WHOLE = {
  MU: ([unit], { density, MU }, parameters) => [
    /^[DMI]/.exec(unit)?.[0] ?? MU[0],
    followUnit(parameters, density, { dots: 1, conversion: MU[1] }).conversion,
  ],
  CI: (values) => (/^\d+$/.test(values[0]) && values[0] <= 36 ? values.join().replace(/,+$/, '').split(',') : null),
  PA: (values, settings) => settings.PA.map((_, i) => values[i] || '0'),
  // With only a height or a width, the other one follows it
  CF: ([font, ...size], settings) => {
    const dots = [0, 1].map((i) => Math.round(parseFloat(size[i]) * unitOf(settings)) || 0);
    return [font || settings.CF[0], ...(dots.some(Boolean) ? dots : settings.CF.slice(1))];
  },
};

/** The settings after a command. What it leaves out stays as it was. sets are the commands of a format that it recalls. */
export function follow(settings, { code, parameters, sets }) {
  if (sets) return followAll(settings, sets);
  const values = parameters.split(',').map((value) => value.trim().toUpperCase());
  if (code === 'CW') return values[0] && values[1] ? { ...settings, [`CW${values[0]}`]: [values[1]] } : settings;
  if (!Object.hasOwn(settings, code)) return settings;
  if (WHOLE[code]) return { ...settings, [code]: WHOLE[code](values, settings, parameters) ?? settings[code] };
  const next = settings[code].map((old, i) => {
    if (!values[i]) return old;
    if (FIRST_LETTER.test(code)) return values[i][0];
    const isLength = LENGTHS[code].includes(i);
    const number = parseFloat(values[i]) * (isLength ? unitOf(settings) : 1);
    if (!Number.isFinite(number) || (old === null && number <= 0)) return old;
    return isLength ? Math.round(number) : number;
  });
  return { ...settings, [code]: next };
}

export const followAll = (settings, tokens) => tokens.reduce(follow, settings);

/** Whether a setting is the same in both. */
export const isSame = (one, other, code) => one[code]?.join() === other[code]?.join();

// The shortest command that changes a setting to another one. Its lengths are in dots.
function change(from, to, code) {
  const [, letter] = /^CW(.)/.exec(code) ?? [];
  if (letter) return `^CW${letter},${to[code]}`;
  const values = code === 'CF' ? to.CF.map((value) => value || '') : to[code];
  for (let count = 1; count <= values.length; count++) {
    const parameters = values.slice(0, count).join();
    if (isSame(follow(from, { code, parameters }), to, code)) return `^${code}${parameters}`;
  }
  return `^${code}${values}`;
}

/** The commands that change some settings (codes) to others. A size or font that is not set cannot be put back. */
export function transition(from, to, codes = Object.keys(to).filter((code) => code !== 'density')) {
  const others = codes.filter((code) => code !== 'MU' && to[code] && to[code][0] !== null && !isSame(from, to, code));
  const lengths = others.filter((code) => LENGTHS[code]);
  const fonts = others.filter((code) => /^CW/.test(code)); // before ^CF, which uses their letters
  const rest = others.filter((code) => !LENGTHS[code] && !fonts.includes(code));
  const inDots = { ...from, MU: IN_LABEL.MU };
  const start = lengths.length && !isSame(from, inDots, 'MU') ? writeUnit(inDots.MU, from.MU) : '';
  const wanted = codes.includes('MU') ? to.MU : from.MU;
  const end = writeUnit(wanted, start ? inDots.MU : from.MU);
  return `${start}${[...fonts, ...lengths, ...rest].map((code) => change(inDots, to, code)).join('')}${end}`;
}

function writeUnit([unit, conversion], [oldUnit, old]) {
  if (conversion !== old) return `^MU${unit},1,${conversion}`;
  return unit === oldUnit ? '' : `^MU${unit}`;
}
