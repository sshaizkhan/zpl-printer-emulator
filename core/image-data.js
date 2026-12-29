/** Images whose data is Base64, as it is (:B64:) or compressed (:Z64:). It ends with a checksum. */
// An image: ^GF, ~DG or ~DY, up to its data. Then what the data is, the data, and the checksum
const ENCODED = /([\^~](?:GF|D[GY]\s*(?:[A-Z]:)?)[^:^~]*,\s*):([BZ])64:([^:^~]*):([0-9A-F]{4})?/gi;
const IS_BITMAP = /^(?:\^GF|~DG|~DY[^,]*,[^,]*,\s*G)/i; // and no file such as a PNG

/** The checksum of data in Base64 (CRC-16/XMODEM). */
function checksum(text) {
  let crc = 0;
  for (const byte of Buffer.from(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** What is wrong with the checksum of an image in ZPL, or null. */
function findDamage(zpl) {
  for (const [, , , data, told] of zpl.matchAll(ENCODED)) {
    const expected = checksum(data.replace(/\s/g, ''));
    if (told?.toUpperCase() !== expected) {
      return `The checksum of the image data is ${expected}, but the ZPL has ${told ?? 'none'}`;
    }
  }
  return null;
}

// An image whose data can have digits, up to its data, and the data. That of ~DY is ASCII with A
const WRITTEN =
  /(\^GF\s*A?\s*,[^,^~]*,[^,^~]*,[^,^~]*,|~DG[^,^~]*,[^,^~]*,[^,^~]*,|~DY[^,^~]*,\s*A\s*,\s*G\s*,[^,^~]*,[^,^~]*,)([^^~]*)/gi;
const FOREIGN = /[^\dA-Fa-fG-Yg-z,!:\s]/; // no digit, and no code of the compression

/** The first character that belongs to no image, in data that is written with digits, or null. A printer ignores it. */
const findForeign = (data) => (/^\s*:[BZ]64:/i.test(data) ? null : (FOREIGN.exec(data)?.[0] ?? null));

/** Leaves such characters out, because Labelize does not print a label with them. */
const removeForeign = (zpl) =>
  zpl.replace(WRITTEN, (all, header, data) =>
    findForeign(data) === null ? all : header + data.replace(new RegExp(FOREIGN, 'g'), '')
  );

/** Write bitmaps in :B64: as hexadecimal digits, because Labelize only knows :Z64:. */
const decodeImages = (zpl) =>
  zpl.replace(ENCODED, (all, header, encoding, data) =>
    encoding.toUpperCase() === 'B' && IS_BITMAP.test(header)
      ? header + Buffer.from(data, 'base64').toString('hex').toUpperCase()
      : all
  );

module.exports = { checksum, decodeImages, findDamage, findForeign, removeForeign };
