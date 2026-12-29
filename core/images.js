/** The images of ^IS: a rendered label in the form in which ~DG sends a graphic. */
const { PNG } = require('pngjs');
const zlib = require('zlib');
const { checksum } = require('./image-data');

const DARK = 128;

/** What to render for the image: turning, mirroring, shifting and doubling are left to the label that recalls it. */
const imageSource = (zpl) => zpl.replace(/\^(?:IS|JM|PO|PM|LT|LS)[^^~]*/gi, '');

/** The parameters of ~DG after the name. Compressed, because a whole label can have a megabyte. */
function toGraphic(png) {
  const { width, height, data } = PNG.sync.read(png);
  const bytesPerRow = Math.ceil(width / 8);
  const dots = Buffer.alloc(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] < DARK && data[i + 3] >= DARK) dots[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  const compressed = zlib.deflateSync(dots).toString('base64');
  return `${dots.length},${bytesPerRow},:Z64:${compressed}:${checksum(compressed)}`;
}

module.exports = { imageSource, toGraphic };
