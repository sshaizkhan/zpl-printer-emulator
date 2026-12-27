/**
 * Links that contain a label, after the # so that no server sees it:
 * - zpl: Base64 of the ZPL, or zplz: Base64 of the ZPL compressed with raw DEFLATE
 * - name, values: the name of the design, and the values of its variables as JSON
 * - open, close: what stands before and after the name of a variable, if not {{ and }}
 * - dpmm: the dots per mm that it is made for
 */
import { DELIMITERS } from './parse.mjs';

const MAX_LENGTH = 5_000_000; // characters

const toBase64 = (bytes) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const fromBase64 = (text) =>
  Uint8Array.from(atob(text.replace(/[\s=]/g, '').replace(/-/g, '+').replace(/_/g, '/')), (character) =>
    character.charCodeAt(0)
  );

const through = (bytes, stream) => new Blob([bytes]).stream().pipeThrough(stream);

// Stops at the limit, because a short link can contain a huge text
async function inflate(bytes) {
  const reader = through(bytes, new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let length = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    length += part.value.length;
    if (length > MAX_LENGTH) {
      await reader.cancel();
      throw new Error('The label is too large');
    }
    parts.push(part.value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** The part of a link after the #. */
export async function toLink({ name, zpl, values = {}, delimiters = DELIMITERS }, density) {
  const bytes = new TextEncoder().encode(zpl);
  const compressed = await new Response(through(bytes, new CompressionStream('deflate-raw'))).arrayBuffer();
  const parameters = new URLSearchParams({ zplz: toBase64(new Uint8Array(compressed)), dpmm: density });
  if (name) parameters.set('name', name);
  if (Object.keys(values).length) parameters.set('values', JSON.stringify(values));
  if (delimiters.open !== DELIMITERS.open || delimiters.close !== DELIMITERS.close) {
    parameters.set('open', delimiters.open);
    parameters.set('close', delimiters.close);
  }
  return parameters.toString();
}

export const isLink = (hash) => /^#(?:.*&)?zplz?=/.test(hash);

/** The design in the part of a link after the #: { name, zpl, values, delimiters, density }. Throws if it is damaged. */
export async function fromLink(hash) {
  const parameters = new URLSearchParams(hash.replace(/^#/, ''));
  // URLSearchParams reads + as a space
  const read = (name) => fromBase64(parameters.get(name).replace(/ /g, '+'));
  const bytes = parameters.has('zplz') ? await inflate(read('zplz')) : read('zpl');
  let values = {};
  try {
    const given = JSON.parse(parameters.get('values') ?? '{}');
    values = Object.fromEntries(Object.entries(given).filter(([, value]) => typeof value === 'string'));
  } catch {
    // Without its values, the label can still be used
  }
  const [open, close] = [parameters.get('open'), parameters.get('close')];
  return {
    name: parameters.get('name') ?? '',
    zpl: new TextDecoder().decode(bytes),
    values,
    delimiters: open && close ? { open, close } : DELIMITERS,
    density: parseInt(parameters.get('dpmm'), 10) || null,
  };
}
