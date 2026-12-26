/** The images of ^IS: a rendered label in the form in which ~DG sends a graphic. */
const { PNG } = require('pngjs');
const zlib = require('zlib');

const DARK = 128;

// The checksum that ends data in Z64 (CRC-16/XMODEM)
function checksum(text) {
  let crc = 0;
  for (const byte of Buffer.from(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** What to render for the image: turning, mirroring and shifting are left to the label that recalls it. */
const imageSource = (zpl) => zpl.replace(/\^(?:IS|PO|PM|LT|LS)[^^~]*/gi, '');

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
