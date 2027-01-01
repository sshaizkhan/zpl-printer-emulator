const { PNG } = require('pngjs');

const NOTICEABLE = 32; // difference in brightness, 0 to 255

// Brightness on white paper
function brightness({ data }, i) {
  const alpha = data[i + 3] / 255;
  const grey = (data[i] + data[i + 1] + data[i + 2]) / 3;
  return grey * alpha + 255 * (1 - alpha);
}

const size = (png) => `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
const isPng = (buffer) =>
  buffer.length > 24 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

/**
 * Compare two PNG files. tolerance is the percentage of pixels that may differ, from 0 to 100, which the caller checks.
 * diff is a PNG with the differences in red, or null when nothing differs or the sizes do. Images of different sizes
 * never match, and are not decoded. Throws for an expected file that is damaged or no PNG.
 */
function comparePng(actual, expected, tolerance = 0) {
  if (!isPng(expected)) throw new Error('The reference is not a PNG file');
  const sizes = { size: size(actual), expectedSize: size(expected) };
  if (sizes.size !== sizes.expectedSize) {
    return { match: false, ...sizes, differentPixels: null, differentPercent: null, diff: null };
  }

  const [a, b] = [PNG.sync.read(actual), PNG.sync.read(expected)];
  const diff = new PNG({ width: a.width, height: a.height });
  let differentPixels = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const value = brightness(a, i);
    const differs = Math.abs(value - brightness(b, i)) > NOTICEABLE;
    if (differs) differentPixels++;
    const faded = 255 - (255 - value) / 4;
    diff.data.set(differs ? [255, 0, 0, 255] : [faded, faded, faded, 255], i);
  }
  const differentPercent = (differentPixels * 100) / (a.width * a.height);
  return {
    match: differentPercent <= tolerance,
    ...sizes,
    differentPixels,
    differentPercent,
    diff: differentPixels ? PNG.sync.write(diff) : null,
  };
}

module.exports = { comparePng };
