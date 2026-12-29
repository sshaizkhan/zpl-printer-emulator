/** Labels can also be sent over TCP as the body of an HTTP POST, for example by a web page or with curl. */
const { isUnfinished } = require('./formats');

const START = 'POST ';
const HEADER = /^POST [^\r\n]* HTTP\/[\d.]+\r\n(?:[^\r\n]+\r\n)*\r\n/;

/**
 * How many bytes of a text (latin1) are the first POST: 0 if it has not arrived completely, and null if it is none.
 * Without a Content-Length, it ends with a label.
 */
function postLength(text) {
  if (text && START.startsWith(text)) return 0;
  if (!text.startsWith(START)) return null;
  const [header] = HEADER.exec(text) ?? [];
  if (!header) return 0;
  const [, size] = /\r\nContent-Length:\s*(\d+)\s*\r\n/i.exec(header) ?? [];
  if (size === undefined) {
    const body = text.slice(header.length);
    return body.trim() && !isUnfinished(body) ? text.length : 0;
  }
  const length = header.length + Number(size);
  return text.length < length ? 0 : length;
}

/** The body of a POST, as { body, isComplete }, or null if data (a Buffer) is none. */
function readPost(data) {
  const text = data.toString('latin1');
  const [header] = HEADER.exec(text) ?? [];
  return header ? { body: data.subarray(header.length), isComplete: postLength(text) !== 0 } : null;
}

module.exports = { postLength, readPost };
