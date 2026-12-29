/** Corrects fonts that Labelize draws in another way than a printer. */
const { DOTS, followUnit } = require('./units');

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
const LARGEST_IN_LABELS = 2; // of the other fonts, by the longer side of the label. Larger ones take seconds to draw
const WIDTH_OF_B = 11; // Labelize multiplies the width of font B by this instead of 7

const isGiven = (value) => value !== undefined;

// The height for a width in dots that is given alone
const heightFor = (font, width) => {
  const [height, one] = BITMAP_FONTS[font] ?? [1, 1];
  return (width / one) * height;
};

/**
 * Gives ^A and ^CF without a size the last one of ^CF, except for fonts P to V, which only have one size unless ^CW gives
 * the letter another font (renamed). ^CF with only a width gets its height, because Labelize takes the one before.
 */
function completeSizes(zpl, dpmm, renamed) {
  let unit = DOTS;
  let usual; // the height and the width of ^CF in dots, 0 for one that is not given
  return zpl.replace(/\^(MU|CF|A[A-Z\d@])([^^~]*)/gi, (command, code, parameters) => {
    if (/^A[P-V]$/i.test(code) && !renamed.has(code[1].toUpperCase())) return command;
    const [first, high, wide, ...others] = parameters.split(',');
    if (code.toUpperCase() === 'MU') {
      unit = followUnit(parameters, dpmm, unit);
      return command;
    }
    const size = [high, wide].map((value) => parseFloat(value) * unit.dots || 0);
    const isUsual = code.toUpperCase() === 'CF';
    if (size.some(Boolean)) {
      if (!isUsual) return command;
      usual = size;
      if (size[0]) return command;
      return `^CF${[first, heightFor(first.trim().toUpperCase(), size[1]) / unit.dots, wide].join()}`;
    }
    if (!usual) return command;
    return [`^${code}${first}`, ...usual.map((value) => (value ? value / unit.dots : '')), ...others].join();
  });
}

/**
 * Gives bitmap fonts a size that a printer has, and font D the letters of font C, which are the same on a printer.
 * A font from a file that is not stored is replaced by font A. longest is the longer side of the label in dots.
 */
function limitFonts(sent, dpmm, longest) {
  const limit = longest * LARGEST_IN_LABELS;
  const hasFiles = /~D[BTUY]/i.test(sent);
  const renamed = new Set([...sent.matchAll(/\^CW\s*([A-Z\d])/gi)].map(([, letter]) => letter.toUpperCase()));
  const zpl = completeSizes(sent, dpmm, renamed);
  let unit = DOTS;
  const toDots = (value) => Math.round(parseFloat(value) * unit.dots) || 0;

  return zpl.replace(/\^(MU|CF|A[A-Z\d@])([^^~]*)/gi, (command, code, parameters) => {
    const name = code.toUpperCase();
    const [first, high, wide, ...others] = parameters.split(',');
    if (name === 'MU') {
      unit = followUnit(parameters, dpmm, unit);
      return command;
    }
    const isUsual = name === 'CF';
    const font = isUsual ? first.trim().toUpperCase() : name[1];
    const size = BITMAP_FONTS[font === '@' && !hasFiles ? 'A' : font];
    if (!size || renamed.has(font)) {
      const sizes = [high, wide].map((value) => (toDots(value) > limit ? limit / unit.dots : value));
      return [`^${code}${first}`, ...sizes, ...others].filter(isGiven).join();
    }

    const letter = font === 'D' && !renamed.has('C') ? 'C' : font;
    const start = isUsual ? `^CF${letter}` : `^A${letter}${first}`;
    const dots = [toDots(high), toDots(wide)];
    const isTooLarge = dots.some((value, i) => value > LARGEST * size[i]);
    if (!isTooLarge && (font !== 'B' || !(dots[0] || dots[1])))
      return [start, high, wide, ...others].filter(isGiven).join();
    const factors = dots.map((value, i) => Math.min(Math.max(Math.round(value / size[i]), 1), LARGEST));
    const [height, width] = [dots[0] ? factors[0] : factors[1], dots[1] ? factors[1] : factors[0]];
    const widthOfOne = font === 'B' ? WIDTH_OF_B : size[1];
    return [start, (height * size[0]) / unit.dots, (width * widthOfOne) / unit.dots, ...others].join();
  });
}

module.exports = { limitFonts };
