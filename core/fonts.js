/** Corrects fonts that Labelize draws in another way than a printer. */

// The size of the bitmap fonts in dots. They only grow by whole factors, up to LARGEST.
const BITMAP_FONTS = {
  A: [9, 5],
  B: [11, 7],
  C: [18, 10],
  D: [18, 10],
  E: [28, 15],
  F: [26, 13],
  G: [60, 40],
  H: [21, 13],
};
const LARGEST = 10;
const WIDTH_OF_B = 11; // Labelize multiplies the width of font B by this instead of 7

const isGiven = (value) => value !== undefined;
/** The dots in the unit of ^MU, or undefined for another parameter. */
const unitOf = (parameter, dpmm) => ({ D: 1, M: dpmm, I: dpmm * 25.4 })[parameter.trim().toUpperCase()];

/** Gives ^A without a size the last one of ^CF, except for fonts P to V, which only have one size. */
function completeSizes(zpl, dpmm) {
  let unit = 1; // dots
  let usual; // the height and the width of ^CF in dots, 0 for one that is not given
  return zpl.replace(/\^(MU|CF|A[A-OW-Z\d@])([^^~]*)/gi, (command, code, parameters) => {
    const [first, high, wide, ...others] = parameters.split(',');
    if (code.toUpperCase() === 'MU') {
      unit = unitOf(first, dpmm) ?? unit;
      return command;
    }
    const size = [high, wide].map((value) => parseFloat(value) * unit || 0);
    if (size.some(Boolean)) {
      if (code.toUpperCase() === 'CF') usual = size;
      return command;
    }
    if (!usual || code.toUpperCase() === 'CF') return command;
    return [`^${code}${first}`, ...usual.map((value) => (value ? value / unit : '')), ...others].join();
  });
}

/**
 * Gives bitmap fonts a size that a printer has, and font D the letters of font C, which are the same on a printer.
 * A font from a file that is not stored is replaced by font A.
 */
function limitFonts(sent, dpmm) {
  const zpl = completeSizes(sent, dpmm);
  const hasFiles = /~D[BTUY]/i.test(zpl);
  const renamed = new Set([...zpl.matchAll(/\^CW\s*([A-Z\d])/gi)].map(([, letter]) => letter.toUpperCase()));
  let unit = 1; // dots
  const toDots = (value) => Math.round(parseFloat(value) * unit) || 0;

  return zpl.replace(/\^(MU|CF|A[A-H@])([^^~]*)/gi, (command, code, parameters) => {
    const name = code.toUpperCase();
    const [first, high, wide, ...others] = parameters.split(',');
    if (name === 'MU') {
      unit = unitOf(first, dpmm) ?? unit;
      return command;
    }
    const isUsual = name === 'CF';
    const font = isUsual ? first.trim().toUpperCase() : name[1];
    const size = BITMAP_FONTS[font === '@' && !hasFiles ? 'A' : font];
    if (!size || renamed.has(font)) return command;

    const letter = font === 'D' && !renamed.has('C') ? 'C' : font;
    const start = isUsual ? `^CF${letter}` : `^A${letter}${first}`;
    const dots = [toDots(high), toDots(wide)];
    const isTooLarge = dots.some((value, i) => value > LARGEST * size[i]);
    if (!isTooLarge && (font !== 'B' || !(dots[0] || dots[1])))
      return [start, high, wide, ...others].filter(isGiven).join();
    const factors = dots.map((value, i) => Math.min(Math.max(Math.round(value / size[i]), 1), LARGEST));
    const [height, width] = [dots[0] ? factors[0] : factors[1], dots[1] ? factors[1] : factors[0]];
    const widthOfOne = font === 'B' ? WIDTH_OF_B : size[1];
    return [start, (height * size[0]) / unit, (width * widthOfOne) / unit, ...others].join();
  });
}

module.exports = { limitFonts };
