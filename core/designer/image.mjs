/** Turns pictures into ^GF for the designer. */

const DARK = 128;

/**
 * The dots of a picture: an array with 1 for black. gray has a value from 0 to 255 for each dot.
 * With dither, the density of the dots shows how dark it is. brightness goes from -100 to 100.
 */
export function toDots(gray, width, { dither = true, brightness = 0, invert = false } = {}) {
  const values = Float32Array.from(gray, (value) => (invert ? 255 - value : value) + brightness * 1.28);
  const dots = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const isDark = values[i] < DARK;
    dots[i] = isDark ? 1 : 0;
    if (!dither) continue;
    // Floyd-Steinberg: the error goes to the dots that are still to come
    const error = values[i] - (isDark ? 0 : 255);
    const x = i % width;
    const spread = (offset, part) => (values[i + offset] += (error * part) / 16); // outside the array, this does nothing
    if (x + 1 < width) spread(1, 7);
    if (x > 0) spread(width - 1, 3);
    spread(width, 5);
    if (x + 1 < width) spread(width + 1, 1);
  }
  return dots;
}

// The letters that repeat the next character: G to Y are 1 to 19, and g to z are 20 to 400
function repeat(character, count) {
  let result = '';
  let left = count;
  while (left > 400) {
    result += `z${character}`;
    left -= 400;
  }
  if (left < 3) return result + character.repeat(left);
  if (left >= 20) result += String.fromCharCode(102 + Math.floor(left / 20));
  if (left % 20) result += String.fromCharCode(70 + (left % 20));
  return result + character;
}

function compressRow(row, before) {
  if (row === before) return ':';
  const [, start, end] = /^(.*?)(0+|F+)?$/.exec(row);
  const shorten = (text) => text.replace(/(.)\1*/g, (run, character) => repeat(character, run.length));
  if (!end) return shorten(start);
  // A comma fills the row with zeros, and ! with ones. Both only fill whole characters.
  return shorten(start) + (end[0] === '0' ? ',' : '!');
}

/** The command that prints dots. */
export function toGraphicField(dots, width) {
  const bytesPerRow = Math.ceil(width / 8);
  const height = dots.length / width;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const bytes = new Uint8Array(bytesPerRow);
    for (let x = 0; x < width; x++) if (dots[y * width + x]) bytes[x >> 3] |= 0x80 >> (x & 7);
    rows.push(Array.from(bytes, (byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(''));
  }
  const total = bytesPerRow * height;
  return `^GFA,${total},${total},${bytesPerRow},${rows.map((row, y) => compressRow(row, rows[y - 1])).join('')}`;
}
