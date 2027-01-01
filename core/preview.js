/** Makes the image of a label smaller. A model pays for each dot, and only has to see where things are. */
const { PNG } = require('pngjs');
const { readGray } = require('./gray');

const MAX_DOTS = 250_000; // about 330 tokens of Claude. A label of 4 x 6 inches has 990,000 at 203 dpi

/** Returns the PNG with a half, a third or less of its width and height, so that it has at most MAX_DOTS. */
function shrink(png) {
  const { width, height, dots } = readGray(png);
  let factor = 1;
  while ((width / factor) * (height / factor) > MAX_DOTS) factor++;
  if (factor === 1) return png;
  const small = new PNG({ width: Math.ceil(width / factor), height: Math.ceil(height / factor) });
  const sums = new Uint32Array(small.width * small.height);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / factor) * small.width;
    for (let x = 0; x < width; x++) sums[row + Math.floor(x / factor)] += 255 - dots[y * width + x];
  }
  sums.forEach((dark, i) =>
    small.data.fill(255 - Math.round(dark / factor ** 2), i * 4, i * 4 + 3).fill(255, i * 4 + 3, i * 4 + 4)
  );
  return PNG.sync.write(small, { colorType: 0 });
}

module.exports = { shrink };
