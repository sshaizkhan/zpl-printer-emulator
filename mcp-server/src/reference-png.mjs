/** Reads the PNG that a call sends. Everything that decides how much memory it needs is checked before it is unpacked. */
import { ToolError } from './errors.mjs';

const SIGNATURE = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const DATA_URL = /^data:image\/png;base64,/;
const BASE64 = /^[A-Z\d+/]+={0,2}$/i;

const refuse = (reason) => new ToolError('invalid_arguments', `referencePng: ${reason}`);

// pngjs would use the last one, whose size is not the one that is checked
function countHeaders(png) {
  let count = 0;
  for (let at = SIGNATURE.length; at + 8 <= png.length; at += png.readUInt32BE(at) + 12) {
    if (png.toString('latin1', at + 4, at + 8) === 'IHDR') count++;
  }
  return count;
}

/** Returns { png, width, height }. checkPixels({ width, height }) throws if the image is too large. */
export function readReference(text, checkPixels) {
  const data = text
    .trim()
    .replace(DATA_URL, '')
    .replace(/[\r\n]/g, '');
  if (!BASE64.test(data)) throw refuse('must be a PNG file as Base64');
  const png = Buffer.from(data, 'base64');
  // The header is always the first part, with a fixed length
  const isPng = png.subarray(0, 8).equals(SIGNATURE) && png.length > 33 && png.toString('latin1', 12, 16) === 'IHDR';
  if (!isPng || png.readUInt32BE(8) !== 13) throw refuse('is not a PNG file');
  const [width, height, interlace] = [png.readUInt32BE(16), png.readUInt32BE(20), png[28]];
  if (!width || !height) throw refuse('has no pixels');
  if (countHeaders(png) !== 1) throw refuse('is damaged');
  // pngjs unpacks those without a limit
  if (interlace) throw refuse('is interlaced. Save it without that');
  checkPixels({ width, height });
  return { png, width, height };
}

/** Runs compare(), whose only reason to fail is that the reference is damaged. */
export function withReference(compare) {
  try {
    return compare();
  } catch {
    throw refuse('is damaged');
  }
}
