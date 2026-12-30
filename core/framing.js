/**
 * Finds the parts of received data. All of this only reads: it takes data and the prefixes that count for it, and
 * returns numbers of bytes. As latin1, each byte is one character, also when the data ends within a character of UTF-8.
 */
const { CONTROL_BYTES } = require('./capacity');
const { CONTROL_COMMAND } = require('./commands');
const { isComplete } = require('./downloads');
const { isUnfinished, lastOf, printsNothing } = require('./formats');
const { postLength } = require('./http-post');

// Commands that can go on: ~HQ is part of ~HQES, and a character follows ^CC. That one starts no command.
const PARTIAL_COMMAND = /(?<![\^~]C[CTD])[\^~](?:[A-Z]?|HQ[A-Z]?|C[CTD])$/i;
// Set-Get-Do commands end with a space or a new line, and setvar and do have a value before that
const PARTIAL_SGD =
  /!(?: |(?: U| U1\s*| U1\s+[A-Z]+\s*| U1\s+[A-Z]+\s+"[^"\r\n]*"?)|(?: U1\s+(?:setvar|do)\s+"[^"\r\n]*"[ \t]+(?:"[^"\r\n]*"?)?))?$/i;
const BEFORE_SGD = /(?:^|\s|\^XZ|[\^~]C[CDT].|~[A-Z]{2,4}|[\^~](?!F[DVX])[A-Z]{2}[\w.,:-]*)$/i; // what they can follow, apart from a download
const PARTIAL_CONTROL = /^(?:~[A-Z]?|![^^~]*)$/i; // the start of a CONTROL_COMMAND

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

// Where the label or command starts that has not arrived completely, or the end
function completeEnd(zpl) {
  if (isUnfinished(zpl)) return lastOf(zpl, '^XA');
  const command = PARTIAL_COMMAND.exec(zpl)?.index;
  const sgd = PARTIAL_SGD.exec(zpl)?.index;
  const last = zpl.lastIndexOf('~');
  const [header, kind] = (last > zpl.lastIndexOf('^') && /^~D([GUY])[^,]*,?/i.exec(zpl.slice(last))) || [];
  if (!kind) return command ?? (BEFORE_SGD.test(zpl.slice(0, sgd ?? 0).slice(-20)) ? sgd : undefined) ?? zpl.length;
  const isWholeAt = (end) => isComplete(kind.toUpperCase(), zpl.slice(last + header.length, end));
  // An ! can also be part of the data
  return [sgd, zpl.length].find((end) => end && isWholeAt(end)) ?? last;
}

// Finds a command from a position on, which must not go back. It is not looked for again until it is passed
function createSearch(expression, zpl) {
  let found = -1;
  let end = -1;
  return (position) => {
    if (found < position) {
      expression.lastIndex = position;
      const match = expression.exec(zpl);
      [found, end] = match ? [match.index, expression.lastIndex] : [Infinity, Infinity];
    }
    return { start: found, end };
  };
}

/**
 * zpl: what was read from bytes. canGrow: whether it can take more room in the printer than these. With ^XF, a stored
 * format is added, and characters can be written in a longer way.
 */
function partOf(zpl, bytes, isCommands) {
  const { length } = bytes;
  const isLonger = zpl.length > length || Buffer.byteLength(bytes.toString('utf8')) > length;
  return {
    length,
    commandBytes: isCommands ? length : 0,
    canGrow: !isCommands && (isLonger || /\^XF/i.test(zpl)),
    printsNothing: printsNothing(zpl),
  };
}

/**
 * What data consists of. A part is what can be handled by itself: the commands at the start, one format, or what is
 * before that, such as a ~DG. So the data is only read once, however many labels it has.
 *
 * It ends with a format that changes the prefixes, because it is only known after it which ones count. left: the parts
 * that are not taken yet, all together. rest: how many bytes after them are not read for that reason, or are incomplete.
 */
class Reading {
  /** data: a Buffer. Each part has length, commandBytes and canGrow, and either printsNothing or isPost. */
  constructor(data, prefixes) {
    Object.assign(this, { data, prefixes });
    this.parts = [];
    this.next = 0;
    this.left = { length: 0, commandBytes: 0, growing: 0 };
    const text = data.toString('latin1');
    const post = postLength(text);
    if (post !== null) {
      if (post) this._add({ length: post, commandBytes: 0, canGrow: true, isPost: true });
      this.incomplete = post ? '' : text;
    } else {
      const { zpl, toOriginal } = prefixes.clone().readUntilChange(text);
      this._split(data, zpl, toOriginal);
    }
    this.rest = data.length - this.left.length;
  }

  /** The bytes at the end that are not complete, as a part. */
  get end() {
    const end = this.data.subarray(this.data.length - this.rest);
    return { length: end.length, commandBytes: commandBytes(end, this.prefixes) };
  }

  _split(data, zpl, toOriginal) {
    const end = completeEnd(zpl);
    this.incomplete = zpl.slice(end); // what it reads as
    const [findStart, findEnd] = [createSearch(/\^XA/gi, zpl), createSearch(/\^XZ/gi, zpl)];
    for (let position = 0, from = 0; position < end;) {
      const commands = commandsAt(zpl, position);
      let next = position + commands;
      if (!commands) {
        next = findStart(position).start;
        if (next === position) next = findEnd(position).end;
      }
      next = Math.min(next, end);
      const to = toOriginal(next);
      this._add(partOf(zpl.slice(position, next), data.subarray(from, to), commands > 0));
      [position, from] = [next, to];
    }
  }

  _add(part) {
    this.parts.push(part);
    this._count(part, 1);
  }

  _count({ length, commandBytes, canGrow }, sign) {
    this.left.length += sign * length;
    this.left.commandBytes += sign * commandBytes;
    this.left.growing += sign * canGrow;
  }

  get first() {
    return this.parts[this.next];
  }

  /** Nothing completes the end any more, so it is a part as it is. */
  close() {
    if (!this.incomplete) return;
    this._add(partOf(this.incomplete, this.data.subarray(this.data.length - this.rest), false));
    this.incomplete = '';
    this.rest = 0;
  }

  /** The first parts, with so many bytes, are handled. */
  take(length) {
    for (let left = length; left > 0; this.next++) {
      this._count(this.first, -1);
      left -= this.first.length;
    }
  }
}

/**
 * How many bytes of data are commands such as ~HS, which also a full printer handles. Those within a format belong to
 * it. Counts no further than the room that they have.
 */
function commandBytes(data, prefixes) {
  const text = data.toString('latin1');
  if (postLength(text) !== null) return 0;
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

module.exports = { Reading, commandBytes };
