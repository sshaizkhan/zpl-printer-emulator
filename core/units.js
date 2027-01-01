/** The size of a label. The web app has them too, see web/client/vite.config.js. */
const UNITS_PER_INCH = { 1: 1, 2: 2.54, 3: 25.4, 4: 96 }; // of the setting unit: inches, cm, mm, pixels
const MAX_INCHES = { width: 15, height: 39 }; // the largest label

const DPI = { 6: 152, 8: 203, 12: 300, 24: 600 };

/** The dots per inch of a printer with about this many dots per mm. */
const dpi = (density) => DPI[density] ?? density * 25.4;

const DOTS = Object.freeze({ letter: 'D', dots: 1, conversion: 1 }); // the unit at the start of a label

/** The unit after a ^MU with these parameters: its letter, how many dots it has, and the conversion that counts for dots. */
function followUnit(parameters, density, before = DOTS) {
  const [unit, from, to] = parameters.split(',').map((value) => value.trim().toUpperCase());
  const conversion = from > 0 && to > 0 ? to / from : before.conversion;
  const dots = { D: conversion, M: Number(density), I: dpi(density) }[unit];
  return { letter: dots ? unit : before.letter, dots: dots ?? before.dots, conversion };
}

/** The label size in the settings of a printer, in inches. */
function labelSize({ width, height, unit }) {
  const perInch = UNITS_PER_INCH[unit] ?? 1;
  const inches = (value) => Math.round((parseFloat(value) * 1000) / perInch) / 1000;
  return { width: inches(width), height: inches(height) };
}

/**
 * Labels have a whole number of dots, e.g. 812 for 4 inches at 203 dpi.
 * A little is added because 0.005 * 600 is less than 3 for a computer.
 */
const inchesToDots = (inches, density) => Math.floor(inches * dpi(density) + 1e-6);

/** The inches of a label with exactly so many dots, as labelSize() rounds them, so that none gets lost. */
const dotsToInches = (dots, density) => Math.ceil((dots * 1000) / dpi(density)) / 1000;

module.exports = { DOTS, MAX_INCHES, UNITS_PER_INCH, dotsToInches, dpi, followUnit, inchesToDots, labelSize };
