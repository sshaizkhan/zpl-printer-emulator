/**
 * Decides what happens next with data that it is the turn of. Everything before it is handled, so the prefixes and the
 * room in the printer are known. Nothing is changed here.
 */
const { canGrow, commandBytes, completeLength, firstLength, needsNoRoom } = require('./framing');

/**
 * Returns { verdict, length, isCounted }:
 * - accept   so many bytes at the start are handled now. They can make room, so decide again for the rest
 * - wait     for more: it is a part of a label or of a command. isCounted: whether it takes room from others meanwhile.
 *            Not if it does not fit: it can only become a format that prints nothing, or be refused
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

  if (!length) return { verdict: 'wait', length, isCounted: fits(data) };
  const complete = data.subarray(0, length);
  // The dispatcher finds out how large a label is that grows. So nothing after it is handled before that
  const isKnown = capacity.maxBytes === Infinity || !canGrow(complete, prefixes);
  if (fits(complete) && isKnown) return { verdict: 'accept', length };
  length = firstLength(complete, prefixes);
  const first = data.subarray(0, length);
  return { verdict: fits(first) || needsNoRoom(first, prefixes) ? 'accept' : 'refuse', length };
}

module.exports = { decide };
