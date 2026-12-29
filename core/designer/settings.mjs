/**
 * The settings that count for the fields after them: ^FW, ^LH, ^CF, ^BY, ^LR and ^MU. Fields that move to another place
 * in the ZPL take along what they need, see edit.mjs. Lengths are in dots.
 */
const LENGTHS = { LH: [0, 1], CF: [1, 2], BY: [0, 2] }; // the parameters that ^MU counts for

export const defaultSettings = (density) => ({
  density,
  FW: ['N', '0'],
  LH: [0, 0],
  CF: ['A', 9, 0],
  BY: [2, 3, 10],
  LR: ['N'],
  MU: ['D'],
});

/** The dots in one unit of ^MU. */
export const unitOf = ({ density, MU }) => ({ D: 1, M: density, I: density * 25.4 })[MU[0]];

/**
 * A length in the unit of a command, with few decimals. It is never more than the dots, because the size of a Data
 * Matrix is rounded up. Only 1 inch is 203.2 dots, and still 1.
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

/** The settings after a command. What it leaves out stays as it was. */
export function follow(settings, { code, parameters }) {
  if (!Object.hasOwn(settings, code)) return settings;
  const values = parameters.split(',').map((value) => value.trim().toUpperCase());
  if (code === 'MU' && !/^[DMI]/.test(values[0])) return settings;
  const next = settings[code].map((old, i) => {
    if (code === 'CF' && i === 2 && !values[2] && values[1]) return 0; // the width follows a new height
    if (!values[i]) return old;
    if (code === 'LR' || code === 'MU' || code === 'FW') return values[i][0];
    if (typeof old === 'string') return values[i];
    const number = parseFloat(values[i]) * (LENGTHS[code].includes(i) ? unitOf(settings) : 1);
    return Number.isFinite(number) ? (LENGTHS[code].includes(i) ? Math.round(number) : number) : old;
  });
  return { ...settings, [code]: next };
}

export const followAll = (settings, tokens) => tokens.reduce(follow, settings);

const isSame = (one, other) => one.join() === other.join();

// The shortest command that changes a setting to another one. Its lengths are in dots.
function change(from, to, code) {
  for (let count = 1; count <= to[code].length; count++) {
    const parameters = to[code].slice(0, count).join();
    if (isSame(follow(from, { code, parameters })[code], to[code])) return `^${code}${parameters}`;
  }
  return `^${code}${to[code]}`;
}

/** The commands that change some settings (codes) to others. */
export function transition(from, to, codes = Object.keys(LENGTHS).concat('FW', 'LR', 'MU')) {
  const others = codes.filter((code) => !isSame(from[code], to[code]));
  const lengths = others.filter((code) => LENGTHS[code]);
  const start = lengths.length && from.MU[0] !== 'D' ? '^MUD' : '';
  const inDots = { ...from, MU: ['D'] };
  const unit = start ? 'D' : from.MU[0];
  const wanted = codes.includes('MU') ? to.MU[0] : from.MU[0];
  const rest = others.filter((code) => !LENGTHS[code] && code !== 'MU');
  const commands = [...lengths, ...rest].map((code) => change(inDots, to, code));
  return `${start}${commands.join('')}${wanted === unit ? '' : `^MU${wanted}`}`;
}
