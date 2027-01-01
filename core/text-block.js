/**
 * Lays out text blocks (^FB, ^TB) where Labelize does not do so like a printer: hanging indents, several spaces that
 * follow each other, the codes \\ and \-, lines that are about as wide as their block, and in ^TB also < and accents above
 * the first line.
 */
const { decodeHex, indicatorOf } = require('./hex');
const { readInk, runsOf } = require('./raster');
const { firstSerial } = require('./serial');
const { tokenize } = require('./tokens');

const [NEW_LINE, SOFT_HYPHEN] = ['\\&', '\\-'];
const MAX_CHARACTERS = 3000; // of a text in Zebra's guide
const MAX_DIFFERENT = 300; // characters of a text, because each takes some time to measure
const NO_INK = { rows: [[false]], left: 0, top: 0 };
const REPEATED = 20; // a character is measured so many times, because its width is no whole number of dots
const WIDE = 'W';
const [INEXACT, INEXACT_DOTS] = [0.005, 1]; // how far off the width of a line in Labelize can be: a part of it, and dots
const END = 'H'; // after a measured text: a thin character such as | is only grey in small sizes

/** The text of a field, as Labelize prints it. */
function textOf(field) {
  const tokens = tokenize(field);
  const data = tokens.findLast(({ code }) => /^(?:F[DV]|SN)$/.test(code));
  if (!data) return '';
  const indicator = indicatorOf(tokens);
  const written = data.code === 'SN' ? firstSerial(data.parameters, indicator) : data.parameters;
  return decodeHex(written.replace(/[\r\n]/g, ''), indicator);
}

const writeText = (text) =>
  `^FH^FD${text.replace(/[\^~_]/g, (character) => `_${character.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/** The commands of a field that tell how its text looks, which is then not turned. */
const fontOf = (field) =>
  [...field.matchAll(/\^(?:A[A-Z\d@]|FP|CI)[^^~]*/gi)].join('').replace(/(\^A[A-Z\d@])\s*[RIB]/gi, '$1N');

// Labelize would read a \& as a new line
const splitAtNewLines = (text) => text.split(/(?<=\\)(?=&)/);

const rightOf = (image, top, bottom) => {
  const ink = readInk(image, 0, Math.round(top), image.width, Math.round(bottom));
  return ink ? ink.left + ink.rows[0].length : 0;
};

/**
 * Measures texts of a font, see fontOf(). draw(field, height, width) returns the image of a field, on a paper of this
 * size in dots. knownWidth(character) is its width, or undefined if it has to be measured. pitch is how far lines are
 * apart in ^FB, and null if that is too much for a label.
 */
class Font {
  constructor(commands, draw, knownWidth = () => undefined) {
    Object.assign(this, { commands, draw, knownWidth, widths: new Map() });
    const { image, pitch, widest } = this.measureLines('^FB9999,11');
    Object.assign(this, { side: image.width, pitch, widest }); // side: of the paper
  }

  // step: only each so many lines have a text. Those of font B have nothing between them.
  measureLines(block, step = 1) {
    const lines = Array.from({ length: 11 }, (_, i) => (i % step ? '' : WIDE)).join(NEW_LINE);
    const image = this.draw(`^FO0,0${this.commands}${block}^FD${lines}`);
    const ink = readInk(image);
    const tops = ink ? runsOf(ink.rows.map((row) => row.includes(true))).map(({ start }) => start) : [];
    if (tops.length === 1 && step === 1) return this.measureLines(block, 2);
    const pitch = tops.length > 1 ? tops.at(-1) / (tops.length - 1) / step : null;
    return { image, pitch, widest: ink ? ink.rows[0].length : 0 };
  }

  /** How far lines are apart in ^TB, which is more in font 0. */
  get fixedPitch() {
    this.pitchOfFixed ??= this.measureLines(`^TBN,${this.side},${this.side}`).pitch ?? this.pitch;
    return this.pitchOfFixed;
  }

  /** How far ^FT is below the top of a line. */
  get ascent() {
    this.baseline ??= this.measureBaseline();
    return this.baseline;
  }

  measureBaseline() {
    const { commands, pitch } = this;
    const y = Math.ceil(3 * pitch);
    const image = this.draw(`^FO0,0${commands}^FD${WIDE}^FS^FT0,${y}${commands}^FD${WIDE}`, y + 5);
    const [origin, typeset] = [0, Math.round(1.5 * pitch)].map((top) => (readInk(image, 0, top)?.top ?? 0) + top);
    return y - typeset + origin;
  }

  /** How far a text moves the position of printing. */
  widthOf(text) {
    const parts = splitAtNewLines(text);
    return parts.length > 1 ? parts.reduce((sum, part) => sum + this.widthOf(part), 0) : this.measureWidth(text);
  }

  measureWidth(text) {
    const { commands, pitch } = this;
    const [first, second] = [text + END, END].map(
      (line, i) => `^FO0,${Math.ceil(2 * pitch * i)}${commands}${writeText(line)}`
    );
    const image = this.draw(`${first}^FS${second}`, Math.ceil(4 * pitch));
    return rightOf(image, 0, 2 * pitch) - rightOf(image, 2 * pitch, 4 * pitch);
  }

  /** The widths of all characters up to now, by character. */
  widthsOf(characters) {
    const { commands, pitch, side, widths, knownWidth } = this;
    for (const character of characters) {
      const width = knownWidth(character);
      if (width !== undefined) widths.set(character, width);
    }
    const cell = Math.max(1.3 * this.widest, pitch);
    const count = Math.min(REPEATED, Math.ceil(side / cell) + 1);
    const step = Math.ceil(1.6 * pitch);
    const rows = Math.max(Math.floor((2 * side) / step), 1); // of one image, so that it does not get too large
    const all = [...characters].filter((character) => !widths.has(character));
    while (all.length) {
      const list = ['', ...all.splice(0, rows)];
      const fields = list.map((character, i) => {
        return `^FO0,${Math.round((i + 0.2) * step)}${commands}${writeText(character.repeat(count) + END)}`;
      });
      const image = this.draw(fields.join('^FS'), list.length * step, Math.ceil((count + 2) * cell));
      const [end, ...ends] = list.map((_, i) => rightOf(image, i * step, (i + 1) * step));
      ends.forEach((right, i) => widths.set(list[i + 1], (right - end) / count));
    }
    return widths;
  }
}

// ^FB: \& is a new line, \\ is \, and \- is where a word can be divided. Of other codes the \ prints nothing.
const readCodes = (text) =>
  Array.from(text.matchAll(/\\(.?)|./gsu), ([character, code]) => {
    return character === NEW_LINE || character === SOFT_HYPHEN ? character : (code ?? character);
  }).filter(Boolean);

// ^TB: <<> is <, and nothing else between < and > is printed
const readEscapes = (text) =>
  [...text.replace(/<([^][^>]*)(?:>|$)/gu, (_, code) => (code[0] === '<' ? '<' : '')).replaceAll(NEW_LINE, '\n')].map(
    (character) => (character === '\n' ? NEW_LINE : character)
  );

/** The text of a block as it is printed, with a line break where it has a new line. isFixed: whether it is that of ^TB. */
const readBlockText = (text, isFixed) =>
  (isFixed ? readEscapes(text) : readCodes(text))
    .map((character) => ({ [NEW_LINE]: '\n', [SOFT_HYPHEN]: '' })[character] ?? character)
    .join('');

/** Splits characters into lines: [{ characters, end }]. end is the reason: ' ', 'wrap', NEW_LINE or 'text'. */
function breakLines(characters, widths, roomOf, keepsSpaces) {
  const lines = [];
  let from = 0; // of a line
  const isSpace = (i) => characters[i] === ' ';
  const finish = (to, next, end, hyphen = []) => {
    const line = [...characters.slice(from, to), ...hyphen].filter((character) => character !== SOFT_HYPHEN);
    while (line.at(-1) === ' ') line.pop();
    lines.push({ characters: line, end });
    from = next;
  };
  const skipSpaces = () => {
    while (isSpace(from)) from++;
  };
  if (!keepsSpaces) skipSpaces();
  let [width, place] = [0, null]; // of the line up to here, and where it can be divided
  const start = () => ([width, place] = [0, null]);
  for (let i = from; i < characters.length; i++) {
    const character = characters[i];
    const room = roomOf(lines.length);
    if (character === NEW_LINE) {
      finish(i, i + 1, NEW_LINE);
      if (!keepsSpaces) skipSpaces();
      i = from - 1;
      start();
    } else if (character === SOFT_HYPHEN) {
      if (width + widths.get('-') <= room) place = [i, i + 1, 'wrap', ['-']];
    } else {
      if (isSpace(i) && !isSpace(i - 1) && i > from) place = [i, i, ' '];
      width += widths.get(character);
      if (isSpace(i) || width <= room || i === from) continue;
      finish(...(place ?? [i, i, 'wrap']));
      skipSpaces();
      i = from - 1;
      start();
    }
  }
  finish(characters.length, characters.length, 'text');
  return lines;
}

/** Where the parts of a line start: [{ x, text }]. Most lines have only one. */
function placeLine(line, widths, options) {
  return alignLine(line, widths, options).flatMap(({ x, text }) => {
    const [first, ...others] = splitAtNewLines(text);
    const parts = [{ x, text: first }];
    for (const part of others) {
      x += widthOfAll(parts.at(-1).text, widths);
      parts.push({ x, text: part });
    }
    return parts;
  });
}

const widthOfAll = (characters, widths) => [...characters].reduce((sum, character) => sum + widths.get(character), 0);

function alignLine({ characters, end }, widths, { align, room, indent, isLast }) {
  const text = characters.join('');
  const width = widthOfAll(text, widths);
  const space = widths.get(' ');
  const free = room - width;
  // Printers count the space where a line is divided, as far as it fits. In centred lines, they count one after the text.
  let after = end === ' ' ? Math.min(space, Math.max(free, 0)) : 0;
  if (align === 'C' && end === 'text' && space <= free) after = space;
  if (align === 'C') return [{ x: Math.max(indent + (free - after) / 2, 0), text }];
  if (align === 'R') return [{ x: Math.max(indent + free - after, 0), text }];
  const spaces = characters.filter((character) => character === ' ').length;
  if (align !== 'J' || isLast || !spaces) return [{ x: indent, text }];
  const more = (room - width) / spaces;
  let x = indent;
  return text.split(/( +)/).flatMap((part, i) => {
    const start = x;
    for (const character of part) x += widths.get(character) + (character === ' ' ? more : 0);
    return i % 2 || !part ? [] : { x: start, text: part };
  });
}

/**
 * Whether Labelize may divide or align a line in another way than a printer, because the line is about as wide as the
 * block, or ends with a space or inside a word.
 */
function isLineDifferent(characters, widths, { width: room, align }) {
  const split = (limit) => breakLines(characters, widths, () => limit);
  const lines = split(room);
  const describe = (all) => JSON.stringify(all.map((line) => line.characters));
  const margin = room * INEXACT + INEXACT_DOTS;
  if ([room - margin, room + margin].some((limit) => describe(split(limit)) !== describe(lines))) return true;
  if (align === 'R') return lines.some(({ end }) => end === ' ');
  // Labelize counts a space after each centred line
  const hasSpace = (line) => widthOfAll(line.characters, widths) + widths.get(' ') <= room - margin;
  return align === 'C' && lines.some((line) => line.end === 'wrap' || (line.end !== NEW_LINE && !hasSpace(line)));
}

/**
 * The lines of a block when it is not turned, as [{ x, y, text }] from its corner to theirs, or null if Labelize lays it
 * out like a printer. block is { isFixed, width, height, lines, spacing, align, indent }: ^TB has a fixed height, and ^FB
 * a number of lines. knownWidth: see Font.
 */
function layOutBlock(field, block, createFont, knownWidth) {
  const { isFixed, width, spacing, align, indent } = block;
  const text = textOf(field);
  if (text.length > MAX_CHARACTERS) return null;
  const characters = isFixed ? readEscapes(text) : readCodes(text);
  const isIndented = indent > 0 && block.lines > 1;
  // Those at the end of a line do not count, nor in ^FB those at its start
  const isRepeated = (line) => (isFixed ? /^ | {2}/.test(line.trimEnd()) : line.trim().includes('  '));
  const hasSpaces = readBlockText(text, isFixed).split('\n').some(isRepeated);
  const isAccented = isFixed && /[^\0-\x7f]/.test(text);
  const hasCodes = isFixed ? text.includes('<') : /\\(?!&)/.test(text);
  const isPrinted = (character) => character !== NEW_LINE && character !== SOFT_HYPHEN;
  const used = new Set([' ', '-', ...characters.filter(isPrinted)]);
  if (used.size > MAX_DIFFERENT) return null;
  const isOther = isIndented || hasSpaces || isAccented || hasCodes;
  if (!isOther) {
    if (isFixed || !text.trim()) return null;
    const known = new Map([...used].map((character) => [character, knownWidth(character)]));
    const isKnown = [...known.values()].every((value) => value !== undefined);
    // To measure a font takes long, and lines to the left are seldom different
    if (isKnown ? !isLineDifferent(characters, known, block) : !/[CR]/.test(align)) return null;
  }

  const font = createFont();
  if (!font.pitch) return null;
  const widths = font.widthsOf(used);
  if (!isOther && !isLineDifferent(characters, widths, block)) return null;
  const pitch = isFixed ? font.fixedPitch : font.pitch + spacing;
  const maxLines = isFixed ? Math.ceil(block.height / pitch) : block.lines;
  const indentOf = (line) => (line ? indent : 0);
  const lines = breakLines(characters, widths, (line) => Math.max(width - indentOf(line), 0), isFixed);
  if (isIndented && !hasSpaces && !hasCodes && lines.length === 1 && !isLineDifferent(characters, widths, block))
    return null;
  const count = Math.min(lines.length, maxLines);
  if (Math.abs((count - 1) * pitch) > 3 * font.side) return null; // most of it is not on the label
  // ^FB prints the lines that are too many over the last one
  return lines.slice(0, isFixed ? maxLines : lines.length).flatMap((line, i) => {
    const shift = align === 'L' || align === 'J' ? indentOf(i) : 0;
    const parts = placeLine(line, widths, { align, room: width - shift, indent: shift, isLast: i + 1 >= count });
    const y = Math.round(Math.min(i, maxLines - 1) * pitch);
    return parts.map((part) => ({ x: Math.floor(part.x), y, text: part.text }));
  });
}

/** The same for a text that is in no block, where \\& has no meaning. */
function layOutText(field, createFont) {
  const text = textOf(field);
  if (!text.includes(NEW_LINE) || text.length > MAX_CHARACTERS) return null;
  const font = createFont();
  const characters = [...text];
  const used = new Set([' ', ...characters]);
  if (!font.pitch || used.size > MAX_DIFFERENT) return null;
  const parts = placeLine({ characters, end: 'text' }, font.widthsOf(used), { align: 'L', indent: 0 });
  return parts.map((part) => ({ x: Math.floor(part.x), y: 0, text: part.text }));
}

/** The picture of such lines, as { rows, left, top } from the corner of the block. height: that of ^TB, or null */
function drawLines(lines, font, height) {
  const margin = Math.ceil(font.pitch); // for what is drawn outside the block
  const highest = lines.reduce((min, { y }) => Math.min(min, y), 0);
  const lowest = lines.reduce((max, { y }) => Math.max(max, y), 0);
  const right = lines.reduce((max, { x }) => Math.max(max, x), 0);
  const texts = lines.map(
    ({ x, y, text }) => `^FO${x + margin},${y - highest + margin}${font.commands}${writeText(text)}`
  );
  const image = font.draw(texts.join('^FS'), lowest - highest + 3 * margin, right + font.side + margin);
  const ink = readInk(image);
  if (!ink) return NO_INK;
  const top = ink.top - margin + highest;
  const rows = height === null ? ink.rows : ink.rows.slice(0, Math.max(height - top, 0));
  return rows.length ? { rows, left: ink.left - margin, top } : NO_INK;
}

module.exports = { Font, drawLines, fontOf, layOutBlock, layOutText, readBlockText, textOf, writeText };
