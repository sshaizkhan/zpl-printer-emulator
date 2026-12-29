/** Labels can also be sent over TCP as the body of an HTTP POST, for example by a web page or with curl. */
const { isUnfinished } = require('./formats');

const START = 'POST ';
const HEADER = /^POST [^\r\n]* HTTP\/[\d.]+\r\n(?:[^\r\n]+\r\n)*\r\n/;
const CHUNK_SIZE = /([\dA-F]{1,8})[ \t]*(?:;[^\r\n]*)?\r\n/iy;
const TRAILER = /(?:[^\r\n]+\r\n)*\r\n/y;
const NO_CHUNK = /[^\r\n]*\r\n/y; // a whole line

const headerOf = (text) => HEADER.exec(text)?.[0];
const isChunked = (header) => /\r\nTransfer-Encoding:[^\r\n]*\bchunked[ \t]*\r\n/i.test(header);

/**
 * Reads the chunks of a body from start on. Returns { end, chunks }: where they end, and { from, to } of each. end is 0 if
 * not all have arrived, and chunks null if they are damaged. Then nobody knows where the body ends.
 */
function readChunks(text, start) {
  const damaged = { end: text.length, chunks: null };
  const chunks = [];
  for (let position = start; ;) {
    CHUNK_SIZE.lastIndex = position;
    const [line, digits] = CHUNK_SIZE.exec(text) ?? [];
    if (!line) {
      NO_CHUNK.lastIndex = position;
      return NO_CHUNK.test(text) ? damaged : { end: 0, chunks };
    }
    const from = position + line.length;
    const to = from + parseInt(digits, 16);
    if (to === from) {
      TRAILER.lastIndex = from;
      return { end: TRAILER.test(text) ? TRAILER.lastIndex : 0, chunks };
    }
    if (!'\r\n'.startsWith(text.slice(to, to + 2))) return damaged;
    if (text.length < to + 2) return { end: 0, chunks };
    chunks.push({ from, to });
    position = to + 2;
  }
}

/**
 * How many bytes of a text (latin1) are the first POST: 0 if it has not arrived completely, and null if it is none.
 * Without a length and chunks, it ends with a label.
 */
function postLength(text) {
  if (text && START.startsWith(text)) return 0;
  if (!text.startsWith(START)) return null;
  const header = headerOf(text);
  if (!header) return 0;
  if (isChunked(header)) return readChunks(text, header.length).end;
  const [, size] = /\r\nContent-Length:\s*(\d+)\s*\r\n/i.exec(header) ?? [];
  if (size === undefined) {
    const body = text.slice(header.length);
    return body.trim() && !isUnfinished(body) ? text.length : 0;
  }
  const length = header.length + Number(size);
  return text.length < length ? 0 : length;
}

// Whether the client sends no other request over its connection
const isLastRequest = (header) =>
  /\r\nConnection:[^\r\n]*\bclose\b/i.test(header) || /^[^\r\n]* HTTP\/1\.0\r/.test(header);

/**
 * A POST, or null if data (a Buffer) is none:
 * - body
 * - problem: why it cannot be read, or null
 * - isLast: whether the client wants the connection to be closed after it
 */
function readPost(data) {
  const text = data.toString('latin1');
  const header = headerOf(text);
  if (!header) return null;
  const isLast = isLastRequest(header);
  if (postLength(text) === 0) return { body: null, problem: 'The body has not arrived completely', isLast };
  if (!isChunked(header)) return { body: data.subarray(header.length), problem: null, isLast };
  const { chunks } = readChunks(text, header.length);
  if (!chunks) return { body: null, problem: 'The chunks of the body are damaged', isLast };
  return { body: Buffer.concat(chunks.map(({ from, to }) => data.subarray(from, to))), problem: null, isLast };
}

module.exports = { postLength, readPost };
