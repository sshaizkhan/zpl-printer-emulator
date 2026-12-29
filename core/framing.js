/**
 * Finds the parts of received data. All of this only reads: it takes data and the prefixes that count for it, and
 * returns numbers of bytes. As latin1, each byte is one character, also when the data ends within a character of UTF-8.
 */
const { CONTROL_BYTES } = require('./capacity');
const { CONTROL_COMMAND } = require('./commands');
const { isUnfinished, lastOf, printsNothing } = require('./formats');

// Commands that can go on: ~HQ is part of ~HQES, and a character follows ^CC. That one starts no command.
const PARTIAL_COMMAND = /(?<![\^~]C[CTD])[\^~](?:[A-Z]?|HQ[A-Z]?|C[CTD])$/i;
const PARTIAL_CONTROL = /^(?:~[A-Z]?|![^^~]*)$/i; // the start of a CONTROL_COMMAND

const isPost = (text) => text.startsWith('POST ');

/** How long the commands from position on are, with one at the end that has not arrived completely. */
function commandsAt(zpl, position) {
  let end = position;
  while (end - position < CONTROL_BYTES) {
    CONTROL_COMMAND.lastIndex = end;
    if (!CONTROL_COMMAND.test(zpl)) break;
    end = CONTROL_COMMAND.lastIndex;
  }
  return (PARTIAL_CONTROL.test(zpl.slice(end)) ? zpl.length : end) - position;
}

/**
 * How much of data can be handled: what follows is a label or a command that has not arrived completely. A format that
 * changes the prefixes is the end too, because it is only known after it which ones count.
 */
function completeLength(data, prefixes) {
  const text = data.toString('latin1');
  const reader = prefixes.clone();
  const { zpl, toOriginal } = isPost(text) ? reader.normalize(text) : reader.normalizeUntilChange(text);
  let end = zpl.length;
  if (isUnfinished(zpl)) end = lastOf(zpl, '^XA');
  else end = PARTIAL_COMMAND.exec(zpl)?.index ?? end;
  if (isPost(text) && end < zpl.length) return 0; // the header belongs to the whole body
  return toOriginal(end);
}

/**
 * The first part of complete data that can be handled by itself: the commands at its start, one format, or what is before
 * that, such as a ~DG.
 */
function firstLength(data, prefixes) {
  const text = data.toString('latin1');
  if (isPost(text)) return data.length;
  const { zpl, toOriginal } = prefixes.clone().normalize(text);
  const commands = commandsAt(zpl, 0);
  if (commands) return toOriginal(commands);
  const start = zpl.search(/\^XA/i);
  if (start > 0) return toOriginal(start);
  const end = /\^XZ/i.exec(zpl);
  return end ? toOriginal(end.index + end[0].length) : data.length;
}

/** Whether data, which has one format at most, needs no room in the printer, because it prints nothing. */
function needsNoRoom(data, prefixes) {
  return printsNothing(prefixes.clone().normalize(data.toString('latin1')).zpl);
}

/**
 * Whether labels in data can take more room in the printer than data has bytes: with ^XF, a stored format is added, and
 * characters can be written in a longer way.
 */
function canGrow(data, prefixes) {
  const { zpl } = prefixes.clone().normalize(data.toString('utf8'));
  return /\^XF/i.test(zpl) || Buffer.byteLength(zpl) > data.length;
}

/**
 * How many bytes of data are commands such as ~HS, which also a full printer handles. Those within a format belong to
 * it. Counts no further than the room that they have.
 */
function commandBytes(data, prefixes) {
  const text = data.toString('latin1');
  if (isPost(text)) return 0;
  const { zpl } = prefixes.clone().normalize(text);
  const [starts, ends] = [/\^XA/gi, /\^XZ/gi];
  let bytes = 0;
  while (bytes < CONTROL_BYTES) {
    bytes += commandsAt(zpl, ends.lastIndex);
    starts.lastIndex = ends.lastIndex;
    if (!starts.test(zpl)) break;
    ends.lastIndex = starts.lastIndex;
    if (!ends.test(zpl)) break;
  }
  return Math.min(bytes, CONTROL_BYTES);
}

module.exports = { canGrow, commandBytes, completeLength, firstLength, needsNoRoom };
