/**
 * Decides what happens next with data that it is the turn of. Everything before it is handled, so the room in the
 * printer is known. Nothing of the printer is changed here.
 */
const { CONTROL_BYTES } = require('./capacity');

/**
 * reading: see framing.js. Returns { verdict, length, isCounted }:
 * - accept   so many bytes at the start are handled now. They can make room, so decide again for the rest
 * - wait     for more: it is a part of a label or of a command. isCounted: whether it takes room from others meanwhile.
 *            Not if it does not fit: it can only become a format that prints nothing, or be refused
 * - refuse   the printer is full
 * - ignore   nothing completes it any more, and nobody has to know
 *
 * isEnd: whether nothing follows. isRefused: whether that is so because the printer was full.
 */
function decide(reading, { capacity, isEnd, isRefused }) {
  // Commands never need room of their own here: those that wait are limited when they arrive
  const fits = ({ length, commandBytes }) =>
    capacity.fits(length) || capacity.fits(length - Math.min(commandBytes, CONTROL_BYTES));

  // The printer tells what is wrong with an incomplete end, together with what came before it
  if (isEnd && !isRefused) reading.close();
  const { first, left } = reading;
  if (!first)
    return isEnd ? { verdict: 'ignore', length: 0 } : { verdict: 'wait', length: 0, isCounted: fits(reading.end) };
  // The input limit already covers the wire bytes. Only the dispatcher knows what the decoded body needs.
  if (first.isPost) return { verdict: 'accept', length: first.length };
  // The dispatcher finds out how large a label is that grows. So nothing after it is handled before that
  const isKnown = capacity.maxBytes === Infinity || !left.growing;
  if (fits(left) && isKnown) return { verdict: 'accept', length: left.length };
  return { verdict: fits(first) || first.printsNothing ? 'accept' : 'refuse', length: first.length };
}

module.exports = { decide };
