/**
 * Gives each part of a layout its place and size in dots. All sizes follow from one: the height of the normal text. The
 * largest one is taken with which everything fits, and what is left over goes to the barcodes, the titles and the gaps.
 */
const { KINDS, writeBarcode } = require('./barcodes');
const { SMALL } = require('./parse');
const { widthOf, wrap, writeText } = require('./text');

const LEVELS = [1, 2.2, 1.55, 1.2, 0.75]; // of the normal height: no mark, #, ##, ### and ~
const DESCENT = 0.1; // of the height of a font: how far its capitals have to move down to be in the middle
const WORDS = 5; // a text with more of them can have several lines from the start
const SPARE = 0.3; // of the normal height, for each gap between rows before barcodes and titles become larger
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

const isSmall = ({ level }) => level === 0 || level === SMALL;

/** sizes: { unit, contrast, bars, squares, title, free, isWrapping } and the fixed { dot, least, paper, line, measured } */
class Arranger {
  constructor(sizes) {
    Object.assign(this, sizes);
    this.gap = Math.round(this.unit * 0.4);
    this.pad = Math.round(Math.max(this.unit * 0.3, this.line + 3));
    this.between = Math.round(this.unit * 0.9); // columns
  }

  heightOf(level) {
    if (level === SMALL) return Math.max(Math.round(this.unit * LEVELS[SMALL]), this.least);
    const factor = 1 + (LEVELS[level] - 1) * this.contrast * (level === 1 ? this.title : 1);
    return Math.max(Math.round(this.unit * factor), this.least);
  }

  /** The module and box of a barcode in this width, or null if it has no room */
  sizeBarcode(barcode, room) {
    const { width, below } = this.measured.get(barcode);
    const { isSquare, quiet = 10, most = Infinity } = KINDS[barcode.kind];
    const modules = width + 2 * quiet;
    const normal = 0.38 * (this.bars > 0.2 * this.paper.height ? 1.35 : 1) * this.dot;
    const wanted = isSquare ? this.squares / below : Math.min(normal * (this.modules ?? 1), 0.7 * this.dot);
    const least = Math.max(Math.round((isSquare ? 0.35 : 0.19) * this.dot), isSquare ? 2 : 1);
    const module = clamp(Math.min(Math.round(wanted), Math.floor(room / modules)), 0, most);
    if (module < least) return null;
    // The readable line grows with the module, and the bars become lower for that
    const larger = Math.max(module - Math.round(normal), 0);
    const bars = Math.round(Math.max(this.bars - below * larger, this.bars * 0.7));
    const own = isSquare ? below * module + 2 * Math.min(quiet, 2) * module : bars + below * module;
    return { module, bars, width: modules * module, height: Math.ceil(own), quiet: quiet * module, isSquare };
  }

  /** How wide a cell is without line breaks */
  naturalWidth(cell, room) {
    return Math.max(
      ...cell.map(({ barcode, text, level, isForm }) => {
        if (barcode) return this.sizeBarcode(barcode, room)?.width ?? Infinity;
        return widthOf(text, this.heightOf(level)) + 2 + (isForm ? this.formWidth : 0);
      })
    );
  }

  /** Returns { height, draw(x, y, height) } for the lines of a cell, or null if they do not fit */
  cell(cell, width, side) {
    const parts = [];
    for (const { barcode, text, level, align: own, isForm } of cell) {
      if (isForm) {
        const form = this.form({ text, level }, width);
        if (!form) return null;
        parts.push(form);
        continue;
      }
      const align = own ?? side ?? 'L';
      if (barcode) {
        const size = this.sizeBarcode(barcode, width);
        if (!size) return null;
        const free = width - size.width;
        const from = { L: 0, C: free / 2, R: free }[align];
        // At an edge, the empty margin of the label is enough for a part of the quiet zone
        const draw = (left, y) => {
          const x = from || left > this.margin + 1 ? left : left - Math.min(size.quiet, this.margin - 2 * this.dot);
          const inset = size.isSquare ? (size.height - this.measured.get(barcode).below * size.module) / 2 : 0;
          const at = { x: x + from + size.quiet, y: y + inset, module: size.module, bars: size.bars };
          return [writeBarcode(barcode, at, this.measured.get(barcode))];
        };
        parts.push({ height: size.height, draw });
        continue;
      }
      if (!text) {
        parts.push({ height: 0, draw: () => [] });
        continue;
      }
      let height = this.heightOf(level);
      let lines = [text];
      if (widthOf(text, height) > width) {
        // A title that is too wide becomes smaller, but stays larger than the next level. A text only does for a last word.
        const least = { 1: 1.1, 2: 1.1, 3: 1 }[level] ?? (height / this.unit) * 0.94;
        const floor = Math.max(Math.round(this.unit * least), this.least);
        const fitting = Math.floor((height * width) / widthOf(text, height));
        if (fitting >= floor) height = fitting;
        else {
          if (level && level !== SMALL) height = floor;
          if (!this.isWrapping && text.split(/\s+/).length <= WORDS) return null;
          lines = wrap(text, height, width);
          if (!lines) return null;
        }
      }
      const pitch = Math.round(height * 1.06);
      const field = { text, height, align, lines: lines.length, pitch };
      parts.push({
        height: height + (lines.length - 1) * pitch,
        draw: (x, y) => [writeText(field, balance(field, { x, y, width }))],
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
    return { height, draw, sink: this.sinkOf(cell) };
  }

  /** How far a cell with this text moves down, so that its capitals are in the middle of a box */
  sinkOf(cell) {
    return cell.every(isText) ? Math.round(this.heightOf(cell.at(-1).level) * DESCENT) : 0;
  }

  /** How wide a line to write on is at least */
  get formWidth() {
    return Math.min(Math.max(this.unit * 5, 18 * this.dot), 0.3 * this.paper.width);
  }

  /** A text with a line to write on, up to the right side */
  form({ text, level }, width) {
    const height = this.heightOf(level);
    const start = text ? widthOf(text, height) + height * 0.3 : 0;
    if (width - start < this.formWidth * 0.8) return null;
    const room = Math.max(height, Math.round(this.freeHeight * 0.8)); // for the hand
    const draw = (x, y) => {
      const at = Math.round(y + room - this.line);
      const line = `^FO${Math.round(x + start)},${at}^GB${Math.round(width - start)},${this.line},${this.line}^FS`;
      const place = { x, y: y + room - height * 0.85, width: start };
      return text ? [writeText({ text, height, align: 'L', lines: 1, pitch: height }, place), line] : [line];
    };
    return { height: room, draw };
  }

  rowWidths(rows, width) {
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
    // A name and its value, such as Lot | 604182, stand next to each other
    const isList = count === 2 && columns.every((cells) => cells.every((cell) => cell.length === 1 && !cell[0].isForm));
    const isSmaller = isList && rows.every(([[name], [value]]) => value.align !== 'R' && name.level !== 1 && value);
    if (isSmaller && naturals[0] < room / 2) return rest([true, false]);
    return share(naturals, room);
  }

  row({ rows }, width) {
    const widths = this.rowWidths(rows, width);
    if (!widths || widths.some((each) => each < 1)) return null;
    const cells = rows.map((row) => row.map((cell, i) => this.cell(cell, widths[i])));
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
    return { height: sum(heights) + gap * (rows.length - 1), draw };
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
      const least = isEmpty[i] ? Math.max(this.least, this.freeHeight * 0.6) : this.least;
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
          drawn.push(...cell.draw(starts[column], at + line + pad + sink, heights[i] - line - 2 * pad));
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
      if (block.type === 'columns') return room;
      if (block.blocks) return this.naturalOf(block.blocks, room) + 2 * this.edgeOf(block);
      const columns = block.rows[0].map((_, i) =>
        Math.max(...block.rows.map((row) => this.naturalWidth(row[i], room)))
      );
      if (block.type === 'row') return sum(columns) + this.between * (columns.length - 1);
      return sum(columns) + (2 * this.pad + this.line) * columns.length + this.line;
    });
    return Math.min(Math.max(...widths, 0), room);
  }

  columns({ parts, divided }, width) {
    const room = width - this.between * (parts.length - 1);
    const naturals = parts.map((blocks) => this.naturalOf(blocks, room * 0.8));
    // A barcode alone needs no more than its own width
    const isBarcode = parts.map((blocks) =>
      blocks.every(({ rows }) => rows?.every((row) => row.length === 1 && row[0].some(({ barcode }) => barcode)))
    );
    let widths = share(naturals, room);
    if (isBarcode.includes(true) && isBarcode.includes(false)) {
      const barcodes = naturals.map((natural, i) => (isBarcode[i] ? Math.min(natural, room * 0.5) : 0));
      const others = share(
        naturals.filter((_, i) => !isBarcode[i]),
        room - sum(barcodes)
      );
      widths = naturals.map((_, i) => (isBarcode[i] ? barcodes[i] : others.shift()));
    }
    const stacks = parts.map((blocks, i) => this.stack(blocks, widths[i]));
    if (stacks.includes(null)) return null;
    const height = Math.max(...stacks.map((stack) => stack.height));
    const draw = (x, y) => {
      let left = x;
      return stacks.flatMap((stack, i) => {
        const drawn = divided.includes(true) ? stack.draw(left, y) : stack.draw(left, y + (height - stack.height) / 2);
        left += widths[i] + this.between;
        if (divided[i]) {
          const at = Math.round(left - this.between / 2);
          drawn.push(`^FO${at},${Math.round(y)}^GB${this.line},${Math.round(height)},${this.line}^FS`);
        }
        return drawn;
      });
    };
    return { height, draw };
  }

  thicknessOf({ isThick }) {
    return isThick ? this.line * 3 : this.line;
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

  space() {
    return { height: this.freeHeight, draw: () => [] };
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
      const top = y + edge + (room - height - more * inside.gaps) / 2 + Math.min(inside.sink, edge - line - 2);
      const size = `${Math.round(width)},${Math.round(room)}`;
      return [
        `^FO${Math.round(x)},${Math.round(y)}^GB${size},${line}^FS`,
        ...inside.draw(x + edge, top, Math.max(more, 0)),
      ];
    };
    return { height, draw, isHigher: true };
  }

  /** White rows on black */
  bar(block, width) {
    const edge = this.edgeOf(block);
    const inside = this.stack(block.blocks, width - 2 * edge);
    if (!inside) return null;
    const height = Math.round(inside.height + 2 * edge);
    const draw = (x, y) => [
      `^FO${Math.round(x)},${Math.round(y)}^GB${Math.round(width)},${height},${height}^FS`,
      ...inside
        .draw(x + edge, y + edge + Math.min(inside.sink, edge - 2))
        .map((field) => field.replace(/^(\^FO\d+,\d+)/, '$1^FR')),
    ];
    return { height, draw };
  }

  /** Blocks below each other. draw(x, y, more) puts more dots into each gap. */
  stack(blocks, width) {
    const placed = [];
    for (const block of blocks) {
      const each = this[block.type](block, width);
      if (!each) return null;
      placed.push(each);
    }
    // A name stands close to its value
    const isClose = blocks.map((block, i) => isNamed(block, blocks[i + 1], blocks[i + 2]));
    const gaps = Math.max(placed.length - 1, 0) - isClose.filter(Boolean).length;
    const close = Math.round(this.gap * 0.4);
    const height = sum(placed.map((each, i) => each.height + (i ? (isClose[i - 1] ? close : this.gap) : 0)));
    const draw = (x, y, more = 0) => {
      let top = y;
      return placed.flatMap((each, i) => {
        const drawn = each.draw(x, top);
        top += each.height + (isClose[i] ? close : this.gap + more);
        return drawn;
      });
    };
    const last = blocks.at(-1);
    const sink = last?.type === 'row' && last.rows[0].length === 1 ? this.sinkOf(last.rows.at(-1)[0]) : 0;
    return { height, gaps, draw, sink, only: placed.length === 1 ? placed[0] : null };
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

/**
 * Chooses the sizes for a label. fixed: { paper: { width, height }, dot, least, measured }, in dots. dot is how many a
 * mm has. Returns the sizes, or null if there is no room even with the smallest.
 */
function chooseSizes(blocks, fixed) {
  const { paper, dot, least, margin } = fixed;
  const room = { width: paper.width - 2 * margin, height: paper.height - 2 * margin };
  const fits = (sizes) => {
    const stack = new Arranger({ ...fixed, ...sizes }).stack(blocks, room.width);
    return stack && stack.height <= room.height ? stack : null;
  };
  const good = Math.max(least * 1.1, 2.8 * dot);
  const most = Math.max(Math.min(room.height * 0.3, 7 * dot), least);
  const barcodesAt = (k) => ({
    bars: clamp(0.2 * paper.height * k, Math.min(6 * dot, 0.3 * paper.height), 26 * dot),
    squares: clamp(0.26 * Math.min(paper.height, paper.width) * k, 6 * dot, 34 * dot),
  });
  let best = null;
  // Free space only becomes smaller if it would leave too little for the texts
  const isSpaced = blocks.filter(({ type }) => type === 'space').length > 2; // it only separates the rows then
  for (const free of isSpaced ? [0.3, 0.1] : hasFree(blocks) ? [1, 0.6, 0.3, 0.1] : [1]) {
    if (best && best.sizes.unit >= good * 0.9) break;
    for (const isWrapping of [false, true]) {
      for (const contrast of [1, 0.75, 0.5]) {
        for (const k of [1, 0.75, 0.5, 0.3]) {
          const others = { ...barcodesAt(k), contrast, title: 1, free, isWrapping };
          const unit = search(least, most, (each) => fits({ ...others, unit: each }));
          if (unit === null) continue;
          const shown = Math.min(unit / good, 1) + 0.12 * k + 0.25 * contrast;
          const score = shown + 0.2 * free - (isWrapping ? 0.3 : 0);
          if (!best || score > best.score) best = { score, sizes: { ...others, unit } };
        }
      }
    }
  }
  return best && best.sizes;
}

/** Lets the titles and barcodes use what is left over, and returns { fields, sizes } */
function arrange(blocks, fixed, sizes) {
  const { paper, margin } = fixed;
  const room = { width: paper.width - 2 * margin, height: paper.height - 2 * margin };
  const fit = (each, share = 0) => {
    const stack = new Arranger({ ...fixed, ...each }).stack(blocks, room.width);
    return stack && stack.height + share * each.unit * stack.gaps <= room.height ? stack : null;
  };
  let chosen = sizes;
  const grow = (names, most, share) => {
    const at = (factor) => ({
      ...chosen,
      ...Object.fromEntries(names.map((name) => [name, (chosen[name] ?? 1) * factor])),
    });
    const factor = search(1, most, (each) => fit(at(each), share));
    if (factor) chosen = at(factor);
  };
  grow(['title'], 1.35); // first, so that it stays clearly the largest
  grow(['modules'], 1.5); // a wide barcode is easier to read than a high one
  grow(['bars', 'squares'], 1.7, SPARE);
  grow(['title'], 1.9, SPARE);
  const stack = fit(chosen);
  if (!stack) return null;
  if (stack.only?.isHigher) return { fields: stack.only.draw(margin, margin, room.height), sizes: chosen }; // a frame
  const left = room.height - stack.height;
  const more = Math.min(left / (stack.gaps + 1), chosen.unit * 1.2);
  const top = margin + (left - more * stack.gaps) / 2;
  return { fields: stack.draw(margin, top, more), sizes: chosen };
}

module.exports = { arrange, chooseSizes };
