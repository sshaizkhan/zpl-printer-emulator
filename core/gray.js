/** Reads the PNG of a label with one byte for each dot, much faster than pngjs, which needs as long as drawing it. */
const zlib = require('zlib');
const { PNG } = require('pngjs');

const SIGNATURE = 8; // bytes, before the parts of a PNG
const GRAY = 0; // the kind of a PNG with one value for each dot

/** Each row starts with how it is written: as it is, or as the difference from the dots at its left and above it. */
function addDifferences(rows, width, height) {
  const dots = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const from = y * (width + 1);
    const kind = rows[from];
    const to = y * width;
    dots.set(rows.subarray(from + 1, from + 1 + width), to);
    if (!kind) continue;
    for (let x = 0; x < width; x++) {
      const left = x ? dots[to + x - 1] : 0;
      const up = y ? dots[to + x - width] : 0;
      let guess = 0;
      if (kind === 1) guess = left;
      else if (kind === 2) guess = up;
      else if (kind === 3) guess = (left + up) >> 1;
      else {
        const corner = x && y ? dots[to + x - width - 1] : 0;
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        if (a <= b && a <= c) guess = left;
        else guess = b <= c ? up : corner;
      }
      dots[to + x] += guess;
    }
  }
  return dots;
}

/** Any other PNG. What can be seen through is white, like the paper. */
function readAny(png) {
  const { width, height, data } = PNG.sync.read(png);
  const dots = new Uint8Array(width * height);
  for (let i = 0; i < dots.length; i++) dots[i] = data[i * 4 + 3] < 128 ? 255 : data[i * 4];
  return { width, height, dots };
}

/** Returns { width, height, dots }, with 0 for black and 255 for white. */
function readGray(png) {
  let [width, height] = [0, 0];
  const parts = [];
  for (let at = SIGNATURE; at + 8 <= png.length; at += png.readUInt32BE(at) + 12) {
    const name = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + png.readUInt32BE(at));
    if (name === 'IHDR') {
      [width, height] = [data.readUInt32BE(0), data.readUInt32BE(4)];
      if (data[8] !== 8 || data[9] !== GRAY || data[12]) return readAny(png);
    }
    if (name === 'tRNS') return readAny(png);
    if (name === 'IDAT') parts.push(data);
  }
  return { width, height, dots: addDifferences(zlib.inflateSync(Buffer.concat(parts)), width, height) };
}

module.exports = { readGray };
