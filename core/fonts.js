/** Corrects fonts that Labelize draws in another way than a printer. */
const { decodeHex } = require('./fields');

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

/**
 * Gives bitmap fonts a size that a printer has, and font D the letters of font C, which are the same on a printer.
 * A font from a file that is not stored is replaced by font A.
 */
function limitFonts(zpl, dpmm) {
  const hasFiles = /~D[BTUY]/i.test(zpl);
  const renamed = new Set([...zpl.matchAll(/\^CW\s*([A-Z\d])/gi)].map(([, letter]) => letter.toUpperCase()));
  let unit = 1; // dots
  const toDots = (value) => Math.round(parseFloat(value) * unit) || 0;

  return zpl.replace(/\^(MU|CF|A[A-H@])([^^~]*)/gi, (command, code, parameters) => {
    const name = code.toUpperCase();
    const [first, high, wide, ...others] = parameters.split(',');
    if (name === 'MU') {
      unit = { D: 1, M: dpmm, I: dpmm * 25.4 }[first.trim().toUpperCase()] ?? unit;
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

const isGiven = (value) => value !== undefined;

// Labelize 1.16.1 fills these letters at the start of a line when font 0 has this width in dots, at about a third
// of all heights. With one dot less they are right at every height.
const STRIPED = { 40: 'T', 75: 'H', 150: 'H', 165: 'l', 195: 'I' };
// A T has the exact width more often, so it gets another height instead, unless it is higher than HIGHEST_KNOWN.
const STRIPED_T = 40;
const HIGHEST_KNOWN = 200;
const STRIPED_HEIGHTS = new Set([
  10, 12, 14, 16, 18, 20, 23, 24, 28, 31, 32, 33, 36, 37, 39, 40, 45, 46, 47, 48, 51, 55, 56, 59, 62, 63, 64, 65, 66,
  67, 69, 72, 73, 74, 75, 77, 78, 80, 83, 87, 90, 91, 92, 93, 94, 96, 102, 105, 107, 109, 110, 111, 112, 113, 117, 124,
  125, 126, 127, 128, 130, 131, 132, 133, 134, 135, 137, 138, 143, 144, 146, 147, 148, 150, 153, 154, 156, 160, 163,
  165, 166, 169, 173, 174, 177, 179, 180, 182, 183, 184, 185, 186, 188, 189, 192, 193, 197, 199,
]);

/**
 * Gives such a T the nearest height at which it is right, which is 41 for ^A0N,40. The width stays the same.
 * The lines of ^TB and ^FPV have no spacing that could make up for another height, so these become narrower,
 * like the other letters. The block of ^TB becomes narrower as well, so that its lines hold the same words.
 */
function avoidStripes(zpl, dpmm) {
  let unit = 1; // dots
  let usual = {}; // font of ^CF
  let field = {};
  // Labelize ignores fractions of a dot
  const toDots = (value) => (unit === 1 && /\./.test(value) ? 0 : Math.round(parseFloat(value) * unit) || 0);

  return zpl.replace(
    /\^(?:(F[DV])([^^]*)|(MU|CF|A[A-Z\d@]|FB|TB|FP|FH|SN|FS|XZ)([^^~]*))/gi,
    (command, isData, data, code, rest) => {
      const name = (isData || code).toUpperCase();
      const values = (rest ?? '').split(',').map((value) => value.trim());
      if (name === 'MU') unit = { D: 1, M: dpmm, I: dpmm * 25.4 }[values[0].toUpperCase()] ?? unit;
      if (name === 'CF') {
        const height = toDots(values[1]) || usual.height || toDots(values[2]);
        usual = { name: values[0] || usual.name, turn: '', height, width: toDots(values[2]) || height };
      }
      if (name[0] === 'A') {
        const height = toDots(values[1]) || toDots(values[2]);
        field.font = { name: name[1], turn: values[0].slice(0, 1), height, width: toDots(values[2]) || height };
      }
      if (name === 'FB') field.block = values;
      if (name === 'TB') field.textBlock = values;
      if (name === 'FP') field.isVertical = /^V/i.test(values[0]);
      if (name === 'FH') field.hex = values[0][0] ?? '_';
      if (name === 'FS' || name === 'XZ') field = {};
      if (!isData && name !== 'SN') return command;

      const { font = usual, block, textBlock, isVertical, hex } = field;
      const hasLines = block || textBlock || isVertical;
      const height = Math.max(font.height, 10); // the smallest that Labelize draws
      const letter = font.name === '0' && STRIPED[font.width];
      const isT = font.width === STRIPED_T && height <= HIGHEST_KNOWN;
      if (!letter || (isT && !STRIPED_HEIGHTS.has(height))) return command;
      const text = (isData ? data : rest).replace(/[\r\n]/g, '');
      const shown = hex ? decodeHex(text, hex) : text;
      if (!(hasLines ? shown.includes(letter) : shown.startsWith(letter))) return command;

      const setSize = (high, wide) => `^A0${font.turn},${high / unit},${wide / unit}`;
      if (textBlock || isVertical || !isT) {
        const narrow = font.width - 1;
        const [turn, width, ...others] = textBlock ?? [];
        const narrowBlock = `^TB${[turn, Math.round((toDots(width) * narrow) / font.width) / unit, ...others]}`;
        return setSize(height, narrow) + (textBlock ? narrowBlock : '') + command;
      }

      let change = 1;
      while (STRIPED_HEIGHTS.has(height + change)) change = change > 0 ? -change : 1 - change;
      const size = setSize(height + change, font.width);
      if (!block) return size + command;
      const [width, lines = '', spacing, ...others] = block;
      // The lines stay where they are
      return `${size}^FB${[width, lines, (toDots(spacing) - change) / unit, ...others]}${command}`;
    }
  );
}

module.exports = { avoidStripes, limitFonts };
