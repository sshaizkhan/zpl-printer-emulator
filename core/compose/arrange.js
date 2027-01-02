/**
 * Gives each part of a layout its place and size in dots. All sizes follow from one: the height of the normal text. The
 * largest one is taken with which everything fits, and what is left over goes to the barcodes, the titles and the gaps.
 */
const { KINDS, writeBarcode } = require('./barcodes');
const { linesOf } = require('./bind');
const { SMALL } = require('./parse');
const { widthOf, wrap, writeText } = require('./text');

const LEVELS = [1, 2.2, 1.55, 1.2, 0.75]; // of the normal height: no mark, #, ##, ### and ~
const CAPITALS = 0.75; // of the height of a font: how high its capitals are
const RISE = 0.12; // of the height of a large text: what it needs above it
const ACCENT = 0.24; // the same for a capital with an accent
const ABOVE = /[$()[\]{}|@/]/; // characters that are higher than the capitals
const BELOW = /[gjpqyQ,;$()[\]{}|@_ÇçŞşŢţĄąĘę]/; // letters that go below the line
const NEAR = 0.93; // of a size in mm, with which it is right
const DESCENT = 0.1; // of the height of a font: how far its capitals have to move down to be in the middle
const WORDS = 5; // a text with more of them can have several lines from the start
// Of the normal height and of the sizes in mm: for the texts in a black bar that has a size itself
const BAR_TRIES = [
  [1, 1],
  [0.85, 1],
  [0.7, 1],
  [0.55, 1],
  [0.4, 1],
  [0.8, 0.8],
  [0.65, 0.65],
  [0.5, 0.5],
  [0.35, 0.35],
  [0.2, 0.2],
];
const SPARE = 0.3; // of the normal height, for each gap between rows before barcodes and titles become larger
const UNEVEN = 1.7; // columns that need such different widths do not get the same
const TIGHT = [1, 0.6, 0.3]; // of the gaps, the smaller ones only if there is no room otherwise
const STEPS = 14; // of the search for a size

const sum = (list) => list.reduce((total, value) => total + value, 0);
const clamp = (value, least, most) => Math.min(Math.max(value, least), most);

/**
 * The widths of columns with these natural widths: all the same if everything fits then, otherwise those that need less
 * than their share keep what they need.
 */
function share(naturals, room) {
  const equal = room / naturals.length;
  if (naturals.every((natural) => natural <= equal)) return naturals.map(() => equal);
  const total = sum(naturals);
  if (total <= room) return naturals.map((natural) => natural + (room - total) / naturals.length);
  const isSmall = naturals.map(() => false);
  for (;;) {
    const left = room - sum(naturals.filter((_, i) => isSmall[i]));
    const part = left / isSmall.filter((small) => !small).length;
    const next = naturals.findIndex((natural, i) => !isSmall[i] && natural <= part);
    if (next < 0) return naturals.map((natural, i) => (isSmall[i] ? natural : part));
    isSmall[next] = true;
  }
}

/** Makes the block of a centred text narrower, so that its last line is not a single word. It has as many lines as before. */
function balance({ text, height, align, lines }, { x, y, width }) {
  if (align !== 'C' || lines === 1) return { x, y, width };
  let least = width;
  for (let next = width - height / 2; wrap(text, height, next)?.length === lines; next -= height / 2) least = next;
  return { x: x + (width - least) / 2, y, width: least };
}

const isPlain = (line) => !line.barcode && !line.isForm && !line.isTick;
const isText = (line) => !line.barcode && !line.isForm && line.text;
const isOne = ({ type, rows }) =>
  type === 'row' && rows.length === 1 && rows[0].length === 1 && rows[0][0].length === 1;

/** If the second block is the only value of the first one, such as 40 kg in larger letters below the name Weight */
function isNamed(first, second, third) {
  if (!first || !second || !isOne(first) || !isOne(second)) return false;
  const [[[name]], [[value]]] = [first.rows[0], second.rows[0]];
  if (third && isOne(third) && third.rows[0][0][0].level === value.level && !value.barcode) return false; // an address
  if (!isText(name) || name.text.split(/\s+/).length > WORDS) return false;
  if (value.barcode) return !KINDS[value.barcode.kind].isSquare && isSmall(name);
  return isText(value) && isSmall(name) && value.level > 0 && !isSmall(value);
}

const toWhite = (field) => field.replace(/^(\^FO\d+,\d+)/, '$1^FR');

const isSmall = ({ level }) => level === 0 || level === SMALL;

/** The widest text of a list, by its height. All labels of a table have the same lists. */
const widest = new WeakMap();

/** What a text needs above its capitals, as a part of its height */
function aboveOf(text) {
  if (/\p{Lu}[\u0300-\u0315\u0342-\u0344]/u.test(text.normalize('NFD'))) return ACCENT;
  return ABOVE.test(text) ? RISE : 0;
}

/** The texts at the place of a line on all labels of its design, or only its own */
const textsOf = ({ text, twins }) => twins ?? [text];

const isPair = (row) =>
  row.length === 2 && row.every((cell) => cell.length === 1 && isPlain(cell[0]) && cell[0].align !== 'R');

/** The rows with a name and a value that are only divided by lines, by the number of their block. Their values stand below each other. */
function findPairs(blocks) {
  const all = blocks.map(() => []);
  let group = [];
  blocks.forEach(({ type, rows }, i) => {
    if (type === 'row' && rows.every(isPair)) group.push(...rows);
    else if (type !== 'rule' || blocks[i + 1]?.type === 'rule') group = [];
    all[i] = group;
  });
  return all;
}

const isSizedBar = (block) => block?.type === 'bar' && !!block.height && !block.height.isMost;

/** Whether a bar is as high as the other columns: one alone in its column with max or several lines */
const isFilled = ([block, ...more]) =>
  block?.type === 'bar' &&
  !more.length &&
  (block.height
    ? !!block.height.isMost
    : sum(block.blocks.flatMap(({ rows = [] }) => rows.map((row) => Math.max(...row.map(({ length }) => length))))) >
      1);

/**
 * sizes: { unit, contrast, bars, squares, title, most, given, free, wrapping, tight } and the fixed { dot, least, paper, line,
 * measured, turn }. given is which part of the sizes in mm there is room for, and most the height of texts with max.
 */
class Arranger {
  constructor(sizes) {
    Object.assign(this, sizes);
    this.shrunk = {}; // the heights of larger texts that were too wide, by level
    this.reach = new Map(); // how far a bar at the top of a box goes, so that it touches the box
    this.gap = Math.round(this.unit * 0.4 * this.tight);
    this.pad = Math.round(Math.max(this.unit * 0.3 * this.tight, this.line + 3));
    this.between = Math.round(this.unit * 0.9 * Math.max(this.tight, 0.7)); // columns
  }

  heightOf(level) {
    if (level === SMALL) return Math.max(Math.round(this.unit * LEVELS[SMALL]), this.least);
    const factor = 1 + (LEVELS[level] - 1) * this.contrast * (level === 1 ? this.title : 1);
    const height = Math.max(Math.round(this.unit * factor), this.least);
    return Math.min(height, this.limits?.[level] ?? Infinity);
  }

  /** A size of the layout in dots */
  dotsOf({ mm, share }) {
    return (share ? share * this.paper.height : mm * this.dot) * (this.given ?? 1);
  }

  /** The height of the font of a line */
  fontOf({ level, size, height: own }) {
    if (own) return own;
    if (!size) return this.heightOf(level);
    const height = size.isMost ? (this.most ?? this.heightOf(1)) : this.dotsOf(size) / CAPITALS;
    return Math.max(Math.ceil(height), this.least);
  }

  /** Keeps how large something with a size in mm is, if that is different. It is only called for what is drawn. */
  note(name, size, dots, { side = 'high', tolerance = 1 } = {}) {
    if (!size || size.isMost) return;
    const wanted = this.dotsOf(size) / (this.given ?? 1);
    if (dots + tolerance >= wanted * NEAR && dots - tolerance <= wanted / NEAR) return;
    this.notes?.push({ name, side, wanted: wanted / this.dot, got: dots / this.dot });
  }

  /** The largest height with which one of these titles needs two lines, if that is clearly more than with one, or null */
  splitTitle(lines, height, width, single) {
    const isShort = (line) => textsOf(line).some((each) => each.split(/\s+/).length < 3);
    if (!this.isSplit || lines.every(isShort)) return null;
    const texts = lines.flatMap(textsOf);
    const fits = (each) => texts.every((text) => wrap(text, each, width)?.length <= 2);
    let split = height;
    while (split > single && !fits(split)) split -= 1;
    return split >= single * 1.25 ? split : null;
  }

  /** The module and box of a barcode in this width, or null if it has no room. The widest one of its design decides. */
  sizeBarcode({ barcode, twins, size: own }, room) {
    const all = (twins ?? [barcode]).map((each) => this.measured.get(each));
    // Each code with a size in mm has it, and the place is for the largest
    if (own && KINDS[barcode.kind].isSquare && all.length > 1) {
      const each = all.map((_, i) => this.sizeBarcode({ barcode: twins[i], size: own }, room));
      if (each.includes(null)) return null;
      const [width, height] = ['width', 'height'].map((side) => Math.max(...each.map((size) => size[side])));
      return { ...each[twins.indexOf(barcode)], width, height };
    }
    const width = Math.max(...all.map((each) => each.width));
    const below = Math.max(...all.map((each) => each.below));
    const { isSquare, quiet = 10, most = Infinity } = KINDS[barcode.kind];
    const modules = width + 2 * quiet;
    const normal = 0.38 * (this.bars > 0.2 * this.paper.height ? 1.35 : 1) * this.dot;
    const least = Math.max(Math.round((isSquare ? 0.35 : 0.19) * this.dot), isSquare ? 2 : 1);
    const wanted = isSquare
      ? Math.max((own ? this.dotsOf(own) : this.squares) / below, least)
      : Math.min(normal * (this.modules ?? 1), 0.7 * this.dot);
    const module = clamp(Math.min(Math.round(wanted), Math.floor(room / modules)), 0, most);
    if (module < least) return null;
    // The readable line grows with the module, and the bars become lower for that
    const larger = Math.max(module - Math.round(normal), 0);
    const bars = Math.round(own ? this.dotsOf(own) : Math.max(this.bars - below * larger, this.bars * 0.7));
    const high = isSquare ? below * module + 2 * Math.min(quiet, 2) * module : bars + below * module;
    const size = { module, bars, height: Math.ceil(high), quiet: quiet * module, isSquare };
    return { ...size, width: modules * module, own: (this.measured.get(barcode).width + 2 * quiet) * module };
  }

  widestOf(line, height) {
    const texts = textsOf(line);
    if (texts.length < 3) return Math.max(...texts.map((text) => widthOf(text, height)));
    if (!widest.has(texts)) widest.set(texts, new Map());
    const known = widest.get(texts);
    if (!known.has(height)) known.set(height, Math.max(...texts.map((text) => widthOf(text, height))));
    return known.get(height);
  }

  /** How wide a cell is without line breaks */
  naturalWidth(cell, room) {
    return Math.max(
      ...cell.map((line) => {
        if (line.barcode) return this.sizeBarcode(line, room)?.width ?? Infinity;
        const height = this.fontOf(line);
        const before = line.isTick ? this.tickOf(height, line.isBullet).width : 0;
        return before + this.widestOf(line, height) + 2 + (line.isForm ? this.formWidth : 0);
      })
    );
  }

  /** Returns { height, draw(x, y, height) } for the lines of a cell, or null if they do not fit */
  cell(cell, width, side, isBeside = false) {
    const parts = [];
    for (const line of cell) {
      const { barcode, text, level, align: own, isForm } = line;
      if (isForm) {
        const form = this.form(line, width);
        if (!form) return null;
        parts.push(form);
        continue;
      }
      if (line.isTick) {
        const tick = this.tick(line, width);
        if (!tick) return null;
        parts.push(tick);
        continue;
      }
      const align = own ?? side ?? 'L';
      if (barcode) {
        const size = this.sizeBarcode(line, width);
        if (!size) return null;
        const free = width - size.own;
        // Bars that fill most of the width look wrong if they are not in the middle
        const isWide = !own && !side && !size.isSquare && size.width > width * 0.5;
        const from = { L: 0, C: free / 2, R: free }[isWide ? 'C' : align];
        // At an edge, the empty margin of the label is enough for a part of the quiet zone
        const draw = (left, y) => {
          const x = from || left > this.margin + 1 ? left : left - Math.min(size.quiet, this.margin - 2 * this.dot);
          const inset = size.isSquare ? (size.height - this.measured.get(barcode).below * size.module) / 2 : 0;
          const at = { x: x + from + size.quiet, y: y + inset, module: size.module, bars: size.bars, turn: this.turn };
          const { kind } = barcode;
          const { below } = this.measured.get(barcode);
          this.note(kind, line.size, size.isSquare ? below * size.module : size.bars, {
            tolerance: size.isSquare ? below / 2 : 1, // it has whole dots
          });
          return [writeBarcode(barcode, at, this.measured.get(barcode))];
        };
        parts.push({ height: size.height, draw });
        continue;
      }
      const texts = textsOf(line);
      if (texts.every((each) => !each)) {
        parts.push({ height: 0, draw: () => [] });
        continue;
      }
      let height = this.fontOf(line);
      let count = 1;
      // Lines of a title have the same size
      const peers =
        level && level !== SMALL
          ? cell.filter((each) => isPlain(each) && each.level === level && this.fontOf(each) === height)
          : [line];
      const widest = Math.max(...peers.map((each) => this.widestOf(each, height)));
      if (widest > width && line.size) {
        // A size in mm is rather kept in several lines than made much smaller
        const fitting = Math.max(Math.floor((height * width) / widest), this.least);
        const most = Math.max(...texts.map((each) => wrap(each, height, width)?.length ?? Infinity));
        if (!line.size.isMost && fitting < height * 0.7 && most < 4) count = most;
        else height = fitting;
        if (texts.some((each) => (wrap(each, height, width)?.length ?? Infinity) > count)) return null;
      } else if (widest > width) {
        // A title that is too wide becomes smaller, but stays larger than the next level. A text only does for a last word.
        const least = { 1: 1.1, 2: 1.1, 3: 1 }[level] ?? (height / this.unit) * 0.94;
        const floor = Math.max(Math.round(this.unit * least), this.least);
        const fitting = Math.floor((height * width) / widest);
        const split = level === 1 ? this.splitTitle(peers, height, width, fitting) : null;
        if (split) {
          [height, this.hasSplit] = [split, true];
        } else if (fitting >= floor) height = fitting;
        else {
          if (level && level !== SMALL) height = floor;
          const words = Math.max(...peers.flatMap(textsOf).map((each) => each.split(/\s+/).length));
          const most = isBeside ? 2 * WORDS : WORDS; // a second line looks wrong beside other texts
          if (words <= (level === 1 || level === 2 ? [most, 2, 0] : [most, WORDS, 0])[this.wrapping]) return null;
        }
        count = Math.max(...texts.map((each) => wrap(each, height, width)?.length ?? Infinity));
        if (count === Infinity) return null;
        if (!split && level && level !== SMALL) this.shrunk[level] = Math.min(this.shrunk[level] ?? height, height);
      }
      const pitch = Math.round(height * 1.06);
      const lines = text ? wrap(text, height, width).length : 1; // the others of the design can have more
      const field = { text, height, align, lines, pitch };
      parts.push({
        height: height + (count - 1) * pitch,
        size: height,
        slack: texts.some((each) => BELOW.test(each)) ? 0 : height * (1 - CAPITALS),
        draw: (x, y) => {
          if (text === '') return [];
          this.note(text, line.size, height * CAPITALS);
          return [writeText(field, balance(field, { x, y, width }))];
        },
      });
    }
    const gap = Math.round(this.gap * 0.5);
    const height = sum(parts.map((part) => part.height)) + gap * (parts.length - 1);
    const draw = (x, y, room = height) => {
      let top = y + Math.max((room - height) / 2, 0);
      return parts.flatMap((part) => {
        const drawn = part.draw(x, top);
        top += part.height + gap;
        return drawn;
      });
    };
    return {
      height,
      draw,
      sink: this.sinkOf(cell),
      size: parts[0].size,
      slack: parts.at(-1).slack ?? 0,
      above: cell[0].barcode ? 0 : Math.max(...textsOf(cell[0]).map(aboveOf)),
    };
  }

  /** How far a cell with this text moves down, so that its capitals are in the middle of a box */
  sinkOf(cell) {
    return cell.every(isText) ? Math.round(this.fontOf(cell.at(-1)) * DESCENT) : 0;
  }

  /** How wide a line to write on is at least */
  get formWidth() {
    return Math.min(Math.max(this.unit * 5, 18 * this.dot), 0.3 * this.paper.width);
  }

  /** The square to tick before a text of this height, and how far the text is from its left side */
  tickOf(height, isBullet) {
    const size = Math.round(
      isBullet ? Math.max(height * 0.45, 1.2 * this.dot) : Math.max(height * 0.85, 2.5 * this.dot)
    );
    return { size, width: size + Math.round(height * 0.45) };
  }

  /** The line with a height of its font, if its size has no room together with its square */
  shrinkTick(line, width) {
    const full = this.fontOf(line);
    const isWide = (height) => this.tickOf(height, line.isBullet).width + this.widestOf(line, height) + 1 > width;
    let height = full;
    while (height > this.least && isWide(height)) height -= 1;
    return height < full && (line.size.isMost || height > full * 0.7) ? { ...line, height } : line;
  }

  /** A text with a square to tick before it, or a small black one */
  tick(written, width) {
    const { isBullet } = written;
    const line = written.size ? this.shrinkTick(written, width) : written;
    const full = this.fontOf(line);
    const needed = this.tickOf(full, isBullet).width + this.widestOf(line, full) + 1;
    // The square of a wide title becomes smaller with its text
    const limit = Math.max(Math.floor((full * width) / needed), Math.round(this.unit * 1.1));
    const isLower = !line.size && line.level > 0 && line.level !== SMALL && limit < full;
    if (isLower) this.shrunk[line.level] = Math.min(this.shrunk[line.level] ?? limit, limit);
    const owner = isLower ? new Arranger({ ...this, limits: { ...this.limits, [line.level]: limit } }) : this;
    const room = width - this.tickOf(owner.fontOf(line), isBullet).width;
    const inside = owner.cell([{ ...line, isTick: false, align: 'L' }], room);
    if (!inside) return null;
    const first = inside.size ?? this.fontOf(line); // of several lines. A wide title can be smaller
    const { size, width: start } = this.tickOf(first, isBullet);
    const height = Math.max(inside.height, size);
    const draw = (x, y) => {
      const top = y + Math.max((size - first) / 2, 0);
      const at = Math.round(top + (first - size) / 2 - first * DESCENT * 0.5);
      const square = `^FO${Math.round(x)},${Math.max(at, 0)}^GB${size},${size},${isBullet ? size : this.line}^FS`;
      return [square, ...inside.draw(x + start, top)];
    };
    return { height, draw };
  }

  /** A text with a line to write on, up to the right side */
  form(line, width) {
    const { text } = line;
    const height = this.fontOf(line);
    const widest = this.widestOf(line, height);
    const start = widest ? widest + height * 0.3 : 0;
    if (width - start < this.formWidth * 0.8) return null;
    const room = Math.max(height, Math.round(this.freeHeight * 0.8)); // for the hand
    const draw = (x, y) => {
      const at = Math.round(y + room - this.line);
      const rule = `^FO${Math.round(x + start)},${at}^GB${Math.round(width - start)},${this.line},${this.line}^FS`;
      const place = { x, y: y + room - height * 0.85, width: start };
      if (text) this.note(text, line.size, height * CAPITALS);
      return text ? [writeText({ text, height, align: 'L', lines: 1, pitch: height }, place), rule] : [rule];
    };
    return { height: room, draw };
  }

  /** pairs: other rows whose values stand below those of this one */
  rowWidths(rows, width, pairs) {
    const count = rows[0].length;
    if (count === 1) return [width];
    const room = width - this.between * (count - 1);
    const columns = rows[0].map((_, i) => rows.map((row) => row[i]));
    const isBarcode = columns.map((cells) => cells.some((cell) => cell.some(({ barcode }) => barcode)));
    const naturals = columns.map((cells, i) =>
      isBarcode[i] ? 0 : Math.max(...cells.map((cell) => this.naturalWidth(cell, room)))
    );
    // Barcodes get what the texts leave, but at least half if those can be divided
    let free = Math.max(room - sum(naturals), room * 0.5);
    const isSquare = (i) => columns[i].flat().every(({ barcode }) => !barcode || KINDS[barcode.kind].isSquare);
    const order = columns.map((_, i) => i).filter((i) => isBarcode[i]);
    order.sort((a, b) => isSquare(b) - isSquare(a)); // those with bars can use what the square ones leave
    order.forEach((i, done) => {
      const own = Math.floor(free / (order.length - done));
      naturals[i] = Math.max(...columns[i].map((cell) => this.naturalWidth(cell, own)));
      free -= naturals[i];
    });
    if (naturals.includes(Infinity)) return null;
    const rest = (isFixed) => {
      const left = room - sum(naturals.filter((_, i) => isFixed[i]));
      const shared = share(
        naturals.filter((_, i) => !isFixed[i]),
        left
      );
      return naturals.map((natural, i) => (isFixed[i] ? natural : shared.shift()));
    };
    if (isBarcode.includes(true) && isBarcode.includes(false)) return rest(isBarcode);
    // A name at the right stands close to its value
    if (count === 2 && columns.every((cells) => cells.every((cell) => cell.every(({ align }) => align === 'R'))))
      if (naturals[1] < room * 0.7) return rest([false, true]);
    // A name and its value, such as Lot | 604182, stand next to each other
    const isList = count === 2 && columns.every((cells) => cells.every((cell) => cell.length === 1 && !cell[0].isForm));
    const isSmaller = isList && rows.every(([[name], [value]]) => value.align !== 'R' && name.level !== 1 && value);
    if (isSmaller && naturals[0] < room / 2) {
      const widest = Math.max(naturals[0], ...pairs.map(([name]) => this.naturalWidth(name, room)));
      if (widest < room / 2) naturals[0] = widest;
      return rest([true, false]);
    }
    return share(naturals, room);
  }

  row({ rows }, width, pairs = []) {
    const widths = this.rowWidths(rows, width, pairs);
    if (!widths || widths.some((each) => each < 1)) return null;
    const before = this.shrunk;
    const cells = rows.map((row) => {
      this.shrunk = {};
      const own = row.map((cell, i) => this.cell(cell, widths[i], undefined, row.length > 1));
      if (row.length === 1 || !Object.keys(this.shrunk).length || own.includes(null)) return own;
      // Texts of the same level beside each other have the same size
      const limited = new Arranger({ ...this, limits: { ...this.limits, ...this.shrunk } });
      const same = row.map((cell, i) => limited.cell(cell, widths[i], undefined, true));
      return same.includes(null) ? own : same;
    });
    if (rows.length === 1 && rows[0].length === 1)
      for (const [level, height] of Object.entries(this.shrunk))
        before[level] = Math.min(before[level] ?? height, height);
    this.shrunk = before;
    if (cells.flat().includes(null)) return null;
    const heights = cells.map((row) => Math.max(...row.map(({ height }) => height)));
    const gap = Math.round(this.gap * 0.7);
    const draw = (x, y) => {
      let top = y;
      return cells.flatMap((row, i) => {
        let left = x;
        const drawn = row.flatMap((cell, column) => {
          const at = left;
          left += widths[column] + this.between;
          return cell.draw(at, top, heights[i]);
        });
        top += heights[i] + gap;
        return drawn;
      });
    };
    const [[only, ...more]] = cells;
    const ends =
      cells.length === 1 && !more.length
        ? { size: only.size, slack: only.slack, above: only.size > 1.5 * this.unit ? only.above : 0 }
        : {};
    return { height: sum(heights) + gap * (rows.length - 1), draw, ...ends };
  }

  /** Names and their larger values need different widths, other columns have the same if they fit */
  shareTable(rows, naturals, room) {
    const isList = rows.every((row) => row.length === 2 && row.every((cell) => cell.length === 1));
    const total = sum(naturals);
    if (!isList || total > room || !rows.every(([[name], [value]]) => isSmall(name) && value.level && !isSmall(value)))
      return share(naturals, room);
    return naturals.map((natural) => (natural / total) * room);
  }

  table({ rows, weights, sides }, width) {
    const { line, pad } = this;
    const count = rows[0].length;
    const room = width - line * (count + 1) - 2 * pad * count;
    const columns = rows[0].map((_, i) => rows.map((row) => row[i]));
    const naturals = columns.map((cells) => Math.max(...cells.map((cell) => this.naturalWidth(cell, room))));
    if (naturals.includes(Infinity)) return null;
    const weighted = weights?.map((weight) => (weight / sum(weights)) * (width - line) - line - 2 * pad);
    const fits = weighted?.every((each, i) => each >= naturals[i]);
    const widths = (fits ? weighted : this.shareTable(rows, naturals, room)).map(Math.floor);
    if (widths.some((each) => each < 1)) return null;
    const cells = rows.map((row) => row.map((cell, i) => this.cell(cell, widths[i], sides[i])));
    if (cells.flat().includes(null)) return null;
    const isEmpty = rows.map((row) => row.every((cell) => cell.every(({ barcode, text }) => !barcode && !text)));
    const heights = cells.map((row, i) => {
      const least = isEmpty[i] ? Math.max(this.least, Math.round(this.freeHeight * 0.6)) : this.least;
      return Math.max(...row.map(({ height }) => height), least) + 2 * pad + line;
    });
    const height = sum(heights) + line;
    const draw = (x, y) => {
      const [left, top, right] = [Math.round(x), Math.round(y), Math.round(x + width)];
      const drawn = [`^FO${left},${top}^GB${right - left},${height},${line}^FS`];
      const starts = widths.map((_, i) => left + line + pad + sum(widths.slice(0, i)) + i * (2 * pad + line));
      for (const start of starts.slice(1)) drawn.push(`^FO${start - pad - line},${top}^GB${line},${height},${line}^FS`);
      let at = top;
      cells.forEach((row, i) => {
        if (i) drawn.push(`^FO${left},${at}^GB${right - left},${line},${line}^FS`);
        row.forEach((cell, column) => {
          const sink = Math.min(cell.sink, pad - 2);
          const isBlack = rows[i][column].some((each) => each.isBlack);
          const [from, size] = [starts[column] - pad - line, widths[column] + 2 * (pad + line)];
          if (isBlack) drawn.push(`^FO${from},${at}^GB${size},${heights[i] + line},${heights[i] + line}^FS`);
          const fields = cell.draw(starts[column], at + line + pad + sink, heights[i] - line - 2 * pad);
          drawn.push(...(isBlack ? fields.map(toWhite) : fields));
        });
        at += heights[i];
      });
      return drawn;
    };
    return { height, draw };
  }

  /** How wide the blocks of a column are, if nothing is divided */
  naturalOf(blocks, room) {
    const widths = blocks.map((block) => {
      if (block.type === 'rule' || block.type === 'space') return 0;
      if (block.width) return this.dotsOf(block.width);
      if (block.type === 'columns') {
        return sum(block.parts.map((part) => this.naturalOf(part, room))) + this.between * (block.parts.length - 1);
      }
      if (block.blocks) return this.naturalOf(block.blocks, room) + 2 * this.edgeOf(block);
      const columns = block.rows[0].map((_, i) =>
        Math.max(...block.rows.map((row) => this.naturalWidth(row[i], room)))
      );
      if (block.type === 'row') return sum(columns) + this.between * (columns.length - 1);
      return sum(columns) + (2 * this.pad + this.line) * columns.length + this.line;
    });
    return Math.min(Math.max(...widths, 0), room);
  }

  /** How wide columns are beside each other */
  columnWidths({ parts, weights }, room) {
    const own = parts.map(([block, ...more]) => (block?.width && !more.length ? this.dotsOf(block.width) : null));
    const rest = parts.filter((_, i) => !own[i]);
    if (rest.length && rest.length < parts.length) {
      // The others share what the black areas leave, which is at least a fifth
      const factor = Math.min((room * 0.8) / sum(own), 1);
      const fixed = own.map((each) => each && each * factor);
      const shares = weights?.filter((_, i) => !own[i]);
      const others = this.columnWidths({ parts: rest, weights: shares }, room - sum(fixed));
      return fixed.map((each) => each ?? others.shift());
    }
    const naturals = parts.map((blocks) => this.naturalOf(blocks, room * 0.8));
    if (weights) return weights.map((weight) => (weight / sum(weights)) * room);
    // A barcode alone needs no more than its own width, or a bit more if it has bars that can become wider
    const only = parts.map((blocks) => {
      const isBarcode = (row) => row.length === 1 && row[0].some(({ barcode }) => barcode);
      if (!blocks.every(({ rows }) => rows?.every(isBarcode))) return null;
      return blocks.every(({ rows }) => rows.flat(2).some(({ barcode }) => barcode && !KINDS[barcode.kind].isSquare))
        ? 'bars'
        : 'squares';
    });
    if (only.every((each) => each) || !only.some((each) => each)) {
      const total = sum(naturals);
      const isUneven = Math.max(...naturals) > UNEVEN * Math.min(...naturals);
      return isUneven && total <= room ? naturals.map((each) => (each / total) * room) : share(naturals, room);
    }
    const texts = naturals.filter((_, i) => !only[i]);
    let free = Math.max(room - sum(texts), room * 0.5);
    let count = only.filter((each) => each).length;
    const barcodes = parts.map((blocks, i) => {
      if (!only[i]) return 0;
      const width = this.naturalOf(blocks, Math.floor(free / count--));
      free -= width;
      return width;
    });
    const spare = Math.max(room - sum(barcodes) - sum(texts), 0) / parts.length;
    only.forEach((each, i) => {
      if (each) barcodes[i] += Math.min(spare, barcodes[i] * 0.6);
    });
    const others = share(texts, room - sum(barcodes));
    return naturals.map((_, i) => (only[i] ? barcodes[i] : others.shift()));
  }

  /** Lets the largest text and the barcodes of a column use the height of the highest column, or those of a bar its height */
  growColumn(blocks, width, height, stack, isBar = false) {
    const found = this.remember(blocks, [width, height, isBar], () => this.findGrowth(blocks, width, height, isBar));
    return found ? new Arranger({ ...this, ...found }).stack(blocks, width) : stack;
  }

  /** What find() returns, or what it did for the same part of another label with the same sizes. So large tables are fast. */
  remember(blocks, more, find) {
    const twins = linesOf(blocks).find((line) => line.twins)?.twins;
    if (!twins || !this.grown) return find();
    const { unit, contrast, title, most, modules, bars, squares, given, free, wrapping, tight, limits } = this;
    const own = [
      unit,
      contrast,
      title,
      most,
      modules,
      bars,
      squares,
      given,
      free,
      wrapping,
      tight,
      limits,
      this.isSplit,
    ];
    const key = JSON.stringify([...more, own, blocks.length, blocks.map(({ type }) => type)]);
    if (!this.grown.has(twins)) this.grown.set(twins, new Map());
    const known = this.grown.get(twins);
    if (!known.has(key)) known.set(key, find());
    return known.get(key);
  }

  /** The larger sizes for growColumn(), or null if there are none */
  findGrowth(blocks, width, height, isBar) {
    const most = this.most ?? this.heightOf(1);
    const sizes = { most, title: this.title, modules: this.modules ?? 1, bars: this.bars, squares: this.squares };
    let isGrown = false;
    for (const [names, limit] of [
      [['most'], 30],
      [['title'], 2.2],
      [['modules'], 1.5],
      [['bars', 'squares'], 1.6],
    ]) {
      const at = (factor) => Object.fromEntries(names.map((name) => [name, sizes[name] * factor]));
      const factor = search(1, limit, (each) => {
        const grown = new Arranger({ ...this, ...sizes, ...at(each) }).stack(blocks, width);
        return grown && grown.height - (isBar ? grown.slack : 0) <= height;
      });
      if (!factor) continue;
      isGrown = true;
      Object.assign(sizes, at(factor));
    }
    return isGrown ? sizes : null;
  }

  columns(block, width) {
    const { parts, divided } = block;
    const room = width - this.between * (parts.length - 1);
    const widths = this.columnWidths(block, room);
    const before = this.shrunk;
    this.shrunk = {};
    let owner = this;
    const titles = []; // of each column
    let stacks = parts.map((blocks, i) => {
      const found = this.shrunk[1];
      delete this.shrunk[1];
      if (i) titles.push(found);
      return this.stack(blocks, widths[i]);
    });
    if (stacks.includes(null)) return null;
    titles.push(this.shrunk[1]);
    // The largest texts are only the same if they nearly are, because one can be a single letter
    if (titles.includes(undefined) || Math.min(...titles) < 0.7 * Math.max(...titles)) delete this.shrunk[1];
    else this.shrunk[1] = Math.min(...titles);
    if (Object.keys(this.shrunk).length) {
      // Texts of the same level beside each other have the same size
      const limited = new Arranger({ ...this, limits: { ...this.limits, ...this.shrunk } });
      const same = parts.map((blocks, i) => limited.stack(blocks, widths[i]));
      if (!same.includes(null)) [owner, stacks] = [limited, same];
    }
    this.shrunk = before;
    const height = Math.max(...stacks.map((stack) => stack.height));
    const filled = parts.map(isFilled);
    const isAll = block === this.frame;
    const draw = (x, y, room = height) => {
      let left = x;
      return stacks.flatMap((stack, i) => {
        const grown = stack.height < room - 1 ? owner.growColumn(parts[i], widths[i], room, stack) : stack;
        const spare = room - grown.height;
        const more = room > height ? Math.min(spare / (grown.gaps + 1), this.unit * 1.2) : 0;
        const top = room > height ? y + (spare - more * grown.gaps) / 2 : y;
        // A black column of the whole label goes up to its edges
        const sides = { left: i ? 0 : this.margin, right: i === parts.length - 1 ? this.margin : 0 };
        const beyond = isAll && filled[i] ? { ...sides, top: this.margin, bottom: this.margin } : undefined;
        const isHigher = filled[i] || (grown.only?.isHigher && room === height);
        const drawn = isHigher ? grown.only.draw(left, y, room, beyond) : grown.draw(left, top, more);
        left += widths[i] + this.between;
        if (divided[i]) {
          const at = Math.round(left - this.between / 2);
          drawn.push(`^FO${at},${Math.round(y)}^GB${this.line},${Math.round(room)},${this.line}^FS`);
        }
        return drawn;
      });
    };
    return { height, draw, isHigher: filled.includes(true) };
  }

  /** A thick frame around the whole label is seen from far away */
  thicknessOf(block) {
    if (!block.isThick) return this.line;
    return block === this.frame
      ? Math.round(Math.max(this.line * 3, 0.025 * Math.min(this.paper.width, this.paper.height)))
      : this.line * 3;
  }

  rule(block, width) {
    const line = this.thicknessOf(block);
    const draw = (x, y) => [`^FO${Math.round(x)},${Math.round(y)}^GB${Math.round(width)},${line},${line}^FS`];
    return { height: line, draw };
  }

  /** What is left free for writing by hand, or less if there is no room */
  get freeHeight() {
    return clamp(0.1 * this.paper.height, 5 * this.dot, 12 * this.dot) * this.free;
  }

  space({ isGap }) {
    return { height: isGap ? this.gap : this.freeHeight, draw: () => [] };
  }

  /** From the outer side of a box or bar to what is in it */
  edgeOf(block) {
    return (block.type === 'box' ? this.thicknessOf(block) : 0) + Math.round(this.pad * 1.4);
  }

  /** Rows with a box around them. draw() can make it higher, and puts the rows in the middle then. */
  box(block, width) {
    const edge = this.edgeOf(block);
    const inside = this.stack(block.blocks, width - 2 * edge);
    if (!inside) return null;
    const line = this.thicknessOf(block);
    const height = inside.height + 2 * edge;
    const draw = (x, y, room = height) => {
      const more = Math.min((room - height) / (inside.gaps + 2), this.unit * 1.5);
      const spare = isSizedBar(block.blocks[0]) ? 0 : room - height - more * inside.gaps; // it touches the box
      const top = y + edge + spare / 2 + Math.min(inside.sink, edge - line - 2);
      const size = `${Math.round(width)},${Math.round(room)}`;
      if (block.isHidden) return [];
      this.reach.set(block.blocks[0], { side: edge, top: top - y });
      return [
        `^FO${Math.round(x)},${Math.round(y)}^GB${size},${line}^FS`,
        ...inside.draw(x + edge, top, Math.max(more, 0)),
      ];
    };
    return { height, draw, isHigher: true };
  }

  /**
   * What is in a bar with this height: { owner, edge, inside, needed }. Its texts are as large as the others if there is room,
   * and only become smaller here if there is not.
   */
  fitBar(block, width, height) {
    let found = null;
    for (const [unit, given] of BAR_TRIES) {
      // Large texts only grow when they are drawn
      const sizes = {
        most: undefined,
        title: Math.min(this.title, 1),
        unit: Math.max(this.unit * unit, this.least),
        given: (this.given ?? 1) * given,
      };
      const owner = new Arranger({ ...this, ...sizes });
      const edge = Math.max(owner.edgeOf(block), Math.round(0.09 * Math.min(width, height)));
      const inside = owner.stack(block.blocks, width - 2 * edge);
      if (!inside) continue;
      found = { owner, edge, inside, needed: Math.ceil(inside.height - inside.slack + 2 * edge) };
      if (found.needed <= height) break;
    }
    return found;
  }

  /** White rows on black. draw() can make it higher, and let it go beyond its place. */
  bar(block, width) {
    const isWide = block === this.first && !block.width; // it goes from edge to edge then
    const own = block.width ? Math.min(Math.round(this.dotsOf(block.width)), width) : width;
    const from = { L: 0, C: (width - own) / 2, R: width - own }[block.align ?? 'L'];
    const isSized = isSizedBar(block);
    const fitting = isSized ? this.fitBar(block, own, this.dotsOf(block.height)) : null;
    const { owner = this, edge = this.edgeOf(block) } = fitting ?? {};
    const inside = isSized ? fitting?.inside : this.stack(block.blocks, own - 2 * edge);
    if (!inside) return null;
    const needed = isSized ? fitting.needed : Math.round(inside.height + 2 * edge);
    const full = isSized ? Math.max(Math.round(this.dotsOf(block.height)), needed) : needed;
    const height = isSized && isWide ? Math.max(full - this.margin, 1) : full;
    const draw = (x, y, room = height, beyond = {}) => {
      if (block.isHidden) return [];
      const reach = (!block.width && this.reach.get(block)) || {};
      const sides = { left: reach.side ?? 0, top: reach.top ?? 0, ...beyond };
      if (isSized) sides.bottom = -sides.top; // it has its height also if it touches the box
      if (isWide) {
        Object.assign(sides, { left: x, right: this.paper.width - x - width, top: y, bottom: 0 });
        if (block === this.frame && room > height) sides.bottom = this.paper.height - y - room;
      }
      const { left, right = left, top, bottom = 0 } = sides;
      const [across, down] = [Math.round(own + left + right), Math.round(room + top + bottom)];
      const isHigher = isSized || room > needed + 1;
      const start = x + from + edge - (isHigher ? left : 0);
      const wide = (isHigher ? across : own) - 2 * edge;
      const high = down - 2 * edge;
      const wider = (isHigher && owner.stack(block.blocks, wide)) || inside;
      const grown = isHigher ? owner.growColumn(block.blocks, wide, high, wider, true) : inside;
      const at = isHigher
        ? y - top + edge + (high - grown.height + grown.slack) / 2
        : y + edge - top / 2 + Math.min(grown.sink, edge - 2);
      this.note('!', block.height, down);
      this.note('!', block.width, across, { side: 'wide' });
      return [
        `^FO${Math.round(x + from - left)},${Math.round(y - top)}^GB${across},${down},${Math.min(across, down)}^FS`,
        ...grown.draw(start, at).map(toWhite),
      ];
    };
    return { height, draw, isHigher: isFilled([block]) };
  }

  /** Blocks below each other. draw(x, y, more) puts more dots into each gap. */
  stack(blocks, width) {
    const placed = [];
    const pairs = findPairs(blocks);
    for (const [i, block] of blocks.entries()) {
      const each = this[block.type](block, width, pairs[i]);
      if (!each) return null;
      placed.push(each);
    }
    // A name stands close to its value
    const isClose = blocks.map((block, i) => isNamed(block, blocks[i + 1], blocks[i + 2]));
    const gaps = Math.max(placed.length - 1, 0) - isClose.filter(Boolean).length;
    const close = Math.round(this.gap * 0.4);
    const rises = placed.map(({ size = 0, above = 0 }, i) => {
      if (!i) return size > 1.5 * this.unit || size > 8 * this.dot ? Math.round(size * above) : 0;
      return Math.max(Math.round(size * above), Math.round((size - 2 * this.unit) * RISE), 0);
    });
    const height = sum(placed.map((each, i) => each.height + rises[i] + (i ? (isClose[i - 1] ? close : this.gap) : 0)));
    const draw = (x, y, more = 0) => {
      let top = y;
      return placed.flatMap((each, i) => {
        top += rises[i];
        const drawn = each.draw(x, top);
        top += each.height + (isClose[i] ? close : this.gap + more);
        return drawn;
      });
    };
    const last = blocks.at(-1);
    const sink = last?.type === 'row' && last.rows[0].length === 1 ? this.sinkOf(last.rows.at(-1)[0]) : 0;
    return { height, gaps, draw, sink, slack: placed.at(-1)?.slack ?? 0, only: placed.length === 1 ? placed[0] : null };
  }
}

/** The largest value from least to most for which test() returns something, or null. It is taken that smaller ones fit too */
function search(least, most, test) {
  let best = test(least) ? least : null;
  if (best === null) return null;
  let [low, high] = [least, most];
  for (let i = 0; i < STEPS && high - low > least * 0.01; i++) {
    const middle = (low + high) / 2;
    if (test(middle)) best = low = middle;
    else high = middle;
  }
  return best;
}

/** If there is something to write on by hand */
const hasFree = (blocks) =>
  blocks.some(
    ({ type, rows = [], parts = [], blocks: inside = [] }) =>
      type === 'space' ||
      rows.some((row) => row.flat().some(({ isForm }) => isForm) || row.flat().every(({ text }) => text === '')) ||
      [...parts, inside].some(hasFree)
  );

const hasMost = (blocks) => linesOf(blocks).some(({ size }) => size?.isMost);

const hasSize = (blocks, test) =>
  blocks.some(
    ({ rows = [], parts = [], blocks: inside = [], height, width }) =>
      [height, width, ...rows.flat(2).map(({ size }) => size)].some((size) => size && test(size)) ||
      [...parts, inside].some((each) => hasSize(each, test))
  );

/** The block at the top, and the frame, if a box is around everything */
const topOf = (blocks) => ({ first: blocks[0], frame: blocks.length === 1 ? blocks[0] : null });

/** The height of a text that is easy to read */
const goodOf = ({ least, dot }) => Math.max(least * 1.1, 2.8 * dot);

/** How high barcodes are at first, from 1 for k down to the smallest */
const barcodeSizes = ({ paper, dot }, k, tight) => ({
  bars: clamp(0.2 * paper.height * k, Math.min(6 * dot, 0.3 * paper.height) * tight, 26 * dot),
  squares: clamp(0.26 * Math.min(paper.height, paper.width) * k, 6 * dot, 34 * dot),
});

/** How many dots of height a label lacks with the smallest sizes, or null if something is too wide */
function findLack(blocks, fixed) {
  const [contrast, tight] = [0.5, TIGHT.at(-1)];
  const smallest = { ...barcodeSizes(fixed, 0.3, tight), contrast, title: 1, free: 0.1, wrapping: 2, tight };
  const sizes = { ...fixed, given: 0.1, ...smallest, unit: fixed.least, ...topOf(blocks) };
  const stack = new Arranger(sizes).stack(blocks, fixed.paper.width - 2 * fixed.margin);
  return stack && Math.ceil(stack.height - (fixed.paper.height - 2 * fixed.margin));
}

/** The same for a label with sizes in mm, which become smaller if there is no room for them. */
function chooseSizes(blocks, fixed) {
  const choose = (given) => {
    const sizes = chooseOthers(blocks, { ...fixed, given });
    return sizes && { ...sizes, given };
  };
  const whole = choose(1);
  if (whole || !hasSize(blocks, (size) => !size.isMost)) return whole;
  let best = choose(0.1); // first, because without room for that, there is none
  if (!best) return null;
  for (let step = 0.45; step > 0.02; step /= 2) best = choose(best.given + step) ?? best;
  return best;
}

/**
 * Chooses the sizes for a label. fixed: { paper: { width, height }, dot, least, measured }, in dots. dot is how many a
 * mm has. Returns the sizes, or null if there is no room even with the smallest.
 */
function chooseOthers(blocks, fixed) {
  const { paper, dot, least, margin } = fixed;
  const room = { width: paper.width - 2 * margin, height: paper.height - 2 * margin };
  const fits = (sizes) => {
    const stack = new Arranger({ ...fixed, ...sizes, ...topOf(blocks) }).stack(blocks, room.width);
    return stack && stack.height <= room.height ? stack : null;
  };
  const good = goodOf(fixed);
  // What is as large as it fits gets the room that the other texts do not need
  const isMost = hasMost(blocks);
  const most = Math.max(Math.min(room.height * 0.3, isMost ? good : 7 * dot), least);
  const barcodesAt = (k, tight) => barcodeSizes(fixed, k, tight);
  // Free space only becomes smaller if it would leave too little for the texts
  const isSpaced = blocks.filter(({ type }) => type === 'space').length > 2; // it only separates the rows then
  const frees = isSpaced ? [0.3, 0.1] : hasFree(blocks) ? [1, 0.6, 0.3, 0.1] : [1];
  for (const tight of TIGHT) {
    let best = null;
    for (const free of frees) {
      if (best && best.sizes.unit >= good * 0.9) break;
      for (const wrapping of [0, 1, 2]) {
        for (const contrast of [1, 0.75, 0.5]) {
          for (const k of [1, 0.75, 0.5, 0.3]) {
            const others = { ...barcodesAt(k, tight), contrast, title: 1, free, wrapping, tight };
            const unit = search(least, most, (each) => fits({ ...others, unit: each }));
            if (unit === null) continue;
            const larger = 0.4 * clamp(unit / good - 1, 0, 1);
            const shown = Math.min(unit / good, 1) + larger + 0.32 * k + 0.25 * contrast;
            const score = shown + 0.2 * free - [0, 0.15, 0.3][wrapping];
            if (!best || score > best.score) best = { score, sizes: { ...others, unit } };
          }
        }
      }
    }
    if (best) return best.sizes;
  }
  return null;
}

/** The sizes with a long title in two lines, if there is room to make it larger that way, or null */
function splitTitle(sizes, fixed, blocks, room) {
  const { unit } = sizes;
  for (const factor of [1, 0.9, 0.8]) {
    // Large texts can become a bit smaller for it
    if (factor < 1 && unit * factor < 1.4 * goodOf(fixed)) return null;
    const found = growSplit({ ...sizes, unit: unit * factor }, fixed, blocks, room);
    if (found) return found;
  }
  return null;
}

function growSplit(sizes, fixed, blocks, room) {
  let found = null;
  search(0.4, 1.6, (factor) => {
    const each = { ...sizes, title: sizes.title * factor, isSplit: true };
    const arranger = new Arranger({ ...fixed, ...each, ...topOf(blocks) });
    const stack = arranger.stack(blocks, room.width);
    if (!stack || stack.height + SPARE * each.unit * stack.gaps > room.height) return false;
    if (arranger.hasSplit) found = each;
    return true;
  });
  return found;
}

/** The stack of a label with these sizes, or null if it is too high. share is the part of the normal height that each gap keeps */
function fitStack(blocks, fixed, sizes, { share = 0, notes } = {}) {
  const width = fixed.paper.width - 2 * fixed.margin;
  const stack = new Arranger({ ...fixed, notes, ...sizes, ...topOf(blocks) }).stack(blocks, width);
  return stack && stack.height + share * sizes.unit * stack.gaps <= fixed.paper.height - 2 * fixed.margin
    ? stack
    : null;
}

/** The sizes with larger titles and barcodes, which use what is left over */
function growSizes(blocks, fixed, sizes) {
  let chosen = sizes;
  const grow = (names, most, share) => {
    const at = (factor) => ({
      ...chosen,
      ...Object.fromEntries(names.map((name) => [name, (chosen[name] ?? 1) * factor])),
    });
    const factor = search(1, most, (each) => fitStack(blocks, fixed, at(each), { share }));
    if (factor) chosen = at(factor);
  };
  if (hasMost(blocks)) {
    chosen = { ...chosen, most: new Arranger({ ...fixed, ...chosen }).heightOf(1) };
    grow(['most'], 30, SPARE);
    grow(['unit'], Math.max((5 * fixed.dot) / chosen.unit, 1), 2 * SPARE); // it was kept small for that
  }
  grow(['title'], 1.35); // first, so that it stays clearly the largest
  grow(['modules'], 1.5); // a wide barcode is easier to read than a high one
  grow(['bars', 'squares'], 1.7, SPARE);
  grow(['title'], 4, SPARE);
  const { paper, margin } = fixed;
  return (
    splitTitle(chosen, fixed, blocks, { width: paper.width - 2 * margin, height: paper.height - 2 * margin }) ?? chosen
  );
}

/**
 * Returns { fields, notes }. notes has the sizes in mm that are different. grown keeps what growSizes() finds, for the other
 * labels of a group: they have the same sizes, and with hundreds of them, each search takes long.
 */
function arrange(blocks, fixed, sizes, grown = new Map()) {
  const { paper, margin } = fixed;
  const key = JSON.stringify(sizes);
  if (!grown.has(key)) grown.set(key, growSizes(blocks, fixed, sizes));
  const chosen = grown.get(key);
  const notes = [];
  const stack = fitStack(blocks, { ...fixed, grown }, chosen, { notes });
  if (!stack) return null;
  const height = paper.height - 2 * margin;
  if (stack.only?.isHigher) return { fields: stack.only.draw(margin, margin, height), notes }; // a frame
  const left = height - stack.height;
  const more = Math.min(left / (stack.gaps + 1), chosen.unit * 1.2);
  const isAtTop = isSizedBar(blocks[0]) && !blocks[0].width; // it is counted from the edge
  const top = margin + (isAtTop ? 0 : (left - more * stack.gaps) / 2);
  return { fields: stack.draw(margin, top, more), notes };
}

module.exports = { arrange, chooseSizes, findLack };
