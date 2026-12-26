import { dotsPerInch } from '@core/label-size.mjs';

/** Lengths on labels are whole dots. The designer shows them in the unit that the user likes. */
export const UNITS = [
  ['mm', 'mm'],
  ['in', 'inch'],
  ['dots', 'dots'],
];
const DECIMALS = { mm: 1, in: 2, dots: 0 };

export const dotsPer = (unit, density) =>
  ({ mm: dotsPerInch(density) / 25.4, in: dotsPerInch(density), dots: 1 })[unit];

export const toDots = (value, unit, density) => Math.round(value * dotsPer(unit, density));

/** With as few decimals as give the same dots again, so 60 mm stay 60 and do not become 60.1. */
export function fromDots(dots, unit, density) {
  const value = dots / dotsPer(unit, density);
  let rounded = 0;
  for (let decimals = 0; decimals <= DECIMALS[unit]; decimals++) {
    rounded = Number(value.toFixed(decimals));
    if (toDots(rounded, unit, density) === Math.round(dots)) break;
  }
  return rounded;
}

export const stepOf = (unit) => ({ mm: 0.5, in: 0.05, dots: 1 })[unit];
