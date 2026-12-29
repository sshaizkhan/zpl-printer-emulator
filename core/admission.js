/**
 * Decides what happens next with data that it is the turn of. Everything before it is handled, so the prefixes and the
 * room in the printer are known. Nothing is changed here.
 */
const { commandBytes, completeLength, firstLength, needsNoRoom } = require('./framing');

/**
 * Returns { verdict, length }:
 * - accept   so many bytes at the start are handled now. They can make room, so decide again for the rest
 * - wait     for more: it is a part of a label or of a command
 * - refuse   the printer is full
 * - ignore   nothing completes it any more, and nobody has to know
 *
 * isEnd: whether nothing follows. isRefused: whether that is so because the printer was full.
 */
function decide(data, { prefixes, capacity, isEnd, isRefused }) {
  // Commands never need room of their own here: those that wait are limited when they arrive
  const fits = (part) => capacity.fits(part.length) || capacity.fits(part.length - commandBytes(part, prefixes));

  let length = completeLength(data, prefixes);
  if (isEnd && isRefused && !length) return { verdict: 'ignore', length };
  // The printer tells what is wrong with an incomplete end, together with what came before it
  if (isEnd && !isRefused && !completeLength(data.subarray(length), prefixes)) length = data.length;

  if (!length) return { verdict: fits(data) || needsNoRoom(data, prefixes) ? 'wait' : 'refuse', length };
  if (fits(data.subarray(0, length))) return { verdict: 'accept', length };
  length = firstLength(data.subarray(0, length), prefixes);
  const first = data.subarray(0, length);
  return { verdict: fits(first) || needsNoRoom(first, prefixes) ? 'accept' : 'refuse', length };
}

module.exports = { decide };
