/** Turns pictures into ^GF for the designer, and changes their size. */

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

export const LIMITS = { min: 1, max: 4000 }; // dots, of the width and height of an image

const isRepeat = /[G-Yg-z]/;

// The data of ^GFA as text with two characters for each byte
function expand(data, rowLength) {
  let result = '';
  let row = '';
  let count = 0;
  const add = (text) => {
    row += text;
    while (row.length >= rowLength) {
      result += row.slice(0, rowLength);
      row = row.slice(rowLength);
    }
  };
  for (const character of data.replace(/\s/g, '')) {
    if (isRepeat.test(character)) {
      const code = character.charCodeAt(0);
      count += code < 97 ? code - 70 : (code - 102) * 20;
      continue;
    }
    if (/[0-9a-f]/i.test(character)) add(character.repeat(count || 1));
    else if (character === ',') add('0'.repeat(rowLength - row.length));
    else if (character === '!') add('F'.repeat(rowLength - row.length));
    else if (character === ':') add(result.slice(-rowLength) || '0'.repeat(rowLength));
    count = 0;
  }
  return result + row;
}

async function readBytes(format, data, bytesPerRow) {
  const [, encoding, base64] = /^\s*:(B64|Z64):([^:]*)/i.exec(data) ?? [];
  if (encoding) {
    const bytes = Uint8Array.from(atob(base64.replace(/\s/g, '')), (character) => character.charCodeAt(0));
    if (encoding.toUpperCase() === 'B64') return bytes;
    const inflated = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(inflated).arrayBuffer());
  }
  if (format !== 'A') throw new Error('The size of an image in binary form cannot be changed');
  const digits = expand(data, bytesPerRow * 2);
  return Uint8Array.from({ length: digits.length >> 1 }, (_, i) => parseInt(digits.slice(i * 2, i * 2 + 2), 16));
}

function headerOf({ parameters }) {
  const [, format, total, perRow, data] =
    /^\s*([ABC])?\s*,[^,]*,\s*(\d+)\s*,\s*(\d+)\s*,(.*)$/is.exec(parameters) ?? [];
  const bytesPerRow = Number(perRow);
  if (!bytesPerRow) return null;
  return { format: format?.toUpperCase() ?? 'A', bytesPerRow, height: Math.ceil(total / bytesPerRow), data };
}

/** The dots of a ^GF command: { dots, width, height }, with 1 for black. */
export async function readGraphicField(token) {
  const { format, bytesPerRow, height, data } = headerOf(token);
  const bytes = await readBytes(format, data, bytesPerRow);
  const width = bytesPerRow * 8;
  const dots = Uint8Array.from({ length: width * height }, (_, i) => (bytes[i >> 3] >> (7 - (i & 7))) & 1);
  return { dots, width, height };
}

// Pictures by the commands that were made of them. An image is resized from its picture, so it stays as sharp as it
// can be however often that happens. A rough limit is enough, because without a picture there are still the dots.
const MAX_PICTURES = 20;
const pictures = new Map();
const keyOf = (text) => text.replace(/[\r\n]/g, '');

/**
 * Remember the picture of a ^GF command: { gray, columns, rows, width, height } and the options of toDots(). gray has
 * columns x rows values, and width and height are the size of the image in dots.
 */
export function rememberPicture(command, picture) {
  pictures.delete(keyOf(command));
  pictures.set(keyOf(command), picture);
  if (pictures.size > MAX_PICTURES) pictures.delete(pictures.keys().next().value);
}

/** The size of a ^GF command in dots, or null if it has none. Its rows are filled up to whole bytes. */
export function sizeOfGraphicField(token) {
  const known = pictures.get(keyOf(token.text));
  if (known) return { width: known.width, height: known.height };
  const header = headerOf(token);
  return header && { width: header.bytesPerRow * 8, height: header.height };
}

/** Change the size of gray values. Smaller ones are averages, and larger ones have steps between them. */
export function resample(gray, columns, rows, width, height) {
  const axis = (from, to) => {
    const step = from / to;
    return Array.from({ length: to }, (_, i) => {
      if (step <= 1) {
        const at = Math.min(Math.max((i + 0.5) * step - 0.5, 0), from - 1);
        const first = Math.floor(at);
        return first + 1 < from
          ? [
              [first, 1 - (at - first)],
              [first + 1, at - first],
            ]
          : [[first, 1]];
      }
      const [start, end] = [i * step, Math.min((i + 1) * step, from)];
      const parts = [];
      for (let j = Math.floor(start); j < end; j++)
        parts.push([j, (Math.min(end, j + 1) - Math.max(start, j)) / (end - start)]);
      return parts;
    });
  };
  const across = axis(columns, width);
  const narrow = new Float32Array(width * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (const [i, part] of across[x]) sum += gray[y * columns + i] * part;
      narrow[y * width + x] = sum;
    }
  }
  const result = new Float32Array(width * height);
  axis(rows, height).forEach((parts, y) => {
    for (const [j, part] of parts)
      for (let x = 0; x < width; x++) result[y * width + x] += narrow[j * width + x] * part;
  });
  return result;
}

// Grays that were turned into patterns have many dots without another beside them, and drawings few
function isPattern(dots, width) {
  let runs = 0;
  let short = 0;
  let start = 0;
  for (let i = 1; i <= dots.length; i++) {
    if (i < dots.length && i % width && dots[i] === dots[i - 1]) continue;
    runs++;
    if (i - start === 1) short++;
    start = i;
  }
  return short / runs > 0.4;
}

async function pictureOf(token) {
  const { dots, width, height } = await readGraphicField(token);
  const dither = isPattern(dots, width);
  let gray = Uint8Array.from(dots, (dot) => (dot ? 0 : 255));
  // The grays between the dots of a pattern
  if (dither)
    gray = resample(
      resample(gray, width, height, width >> 1, (height + 1) >> 1),
      width >> 1,
      (height + 1) >> 1,
      width,
      height
    );
  return { gray, columns: width, rows: height, width, height, dither };
}

/** The same image as a ^GF command of another size. */
export async function resizeGraphicField(token, { width, height }) {
  const size = sizeOfGraphicField(token);
  if (size.width === width && size.height === height) return token.text;
  const picture = pictures.get(keyOf(token.text)) ?? (await pictureOf(token));
  const gray = resample(picture.gray, picture.columns, picture.rows, width, height);
  const command = toGraphicField(toDots(gray, width, picture), width);
  rememberPicture(command, { ...picture, width, height });
  return command;
}
