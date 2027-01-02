/**
 * Reads the short layout of a label, which tells what is where but no positions or sizes. docs/layout.md has all of it.
 * What a part is only depends on the layout. A {column} in it stays as it is written, and bind.js puts a value there.
 * Each line is a row, from top to bottom:
 *
 *   # Title | > ## right        cells next to each other. # is the largest text, then ##, ###, none and ~. > is right, ^ centred
 *   Lot<br>## 604182            several lines in one cell
 *   | Width | 150 cm |          a table with lines around its cells. A row such as |--|-----:| sets widths and sides
 *   | ! Width | ! 150 cm |      cells that are white on black
 *   Name ____                   a text with a line to write on
 *   [ ] Text                    a square to tick before a text
 *   ! Title                     white on a black bar, centred. Such rows below each other share the bar
 *   ---  and  ***               a line over the full width, and a thick one
 *   [code128 ABC-1]             a barcode
 *   _                           free space, for writing by hand
 *   {  left rows  |  right rows  }   each on a line of its own: columns with rows. || draws a line between them
 *   [  rows  ]                  each on a line of its own: a box around rows. [[ and ]] draw a thick one
 *   @sideways                   as the first line of a label: it is turned by 90 degrees
 *   @data                       the lines after it are CSV, with a label for each row. {name} is the value of a column
 */
const { KINDS } = require('./barcodes');

const MAX_DEPTH = 6; // of columns and boxes in each other
const SMALL = 4; // the level of a text with ~
const SIZE = '\\d+(?:\\.\\d+)?(?:[mM][mM]|[cC][mM])|max'; // such as 12mm, or as large as it fits
// Of a bar: the same, its width and height, or a part of the height of the label. 50% OFF is a text, so a mark has to follow
const BAR_SIZE = `\\d+(?:\\.\\d+)?x\\d+(?:\\.\\d+)?(?:[mM][mM]|[cC][mM])|${SIZE}|\\d+(?:\\.\\d+)?%(?=\\s+[#~^<>]|\\s*(?:\\||$))`;
// The marks before a text can be in any order. The space after ^ and > can be missing
const MARKS = new RegExp(`^\\s*((?:(?:[><~]|#{1,3}(?:${SIZE})?)\\s+|>(?=\\S)|\\^\\s*)*)(.*?)\\s*$`, 's');
// The ! can stand after the other marks. Only with a size, the text can be missing
const BEFORE = `^\\s*((?:(?:[><~]|#{1,3}(?:${SIZE})?)\\s+|>|\\^\\s*)*)!`;
const BAR = new RegExp(`${BEFORE}(?:(${BAR_SIZE})\\s*$|(?:(${BAR_SIZE})(?=\\s))?\\s*(?=[^\\s!]))`);
const NEGATIVE = /^[$€£]?\d[\d.,]*\s*(?:[°%€$£].*|\S{0,3})$/; // after a -, such as - 18 °C. Others are in a list
const ONLY_MARKS = new RegExp(`^(?:(?:[><~^]|#{1,3}(?:${SIZE})?)(?:\\s+|$))+$`);
const BLACK_CELL = new RegExp(`${BEFORE}\\s*(?=[^\\s!])`); // of a table
const SIZED = new RegExp(`(?<=(?:^|[\\s|>^])(?:#{1,3}|!))(?:${BAR_SIZE})(?=\\s|$)`, 'g');
const WIDTHS = /^\{\s+(\d+(?:\s*[:|\s]\s*\d+)+)$/; // { 2:1 for columns of which the first is twice as wide
const CLOSING = { '{': '}', '[': ']', '[[': ']]' };
const OPENING = `\\[(?:${Object.keys(KINDS).join('|')})(?::(?:${SIZE}))? `;
const ENDS = '(?=\\s|\\||<br ?/?>|$)'; // what is after the ] of a barcode
// A barcode with its data, which can have a pair of [ and ], but not another barcode. So one without its ] is not found
const BARCODE = new RegExp(`${OPENING}(?:[^[\\]]|(?!${OPENING})\\[[^[\\]]*\\]|\\](?!${ENDS}))+\\]${ENDS}`, 'gi');
const STARTS_BARCODE = new RegExp(`^${OPENING}`, 'i');

/** What is wrong with a layout, for the person or agent that wrote it */
class LayoutError extends Error {
  subject = 'layout'; // what has to be changed
}

/** What a size stands for: { mm }, { share } of the height of the label, or { isMost }, as large as it fits */
function readSize(written) {
  if (!written) return null;
  if (written === 'max') return { isMost: true };
  const [, number, unit] = /^([\d.]+)(.+)$/.exec(written.toLowerCase());
  if (!(number > 0)) return null;
  return unit === '%' ? { share: number / 100 } : { mm: number * (unit === 'cm' ? 10 : 1) };
}

/** The same for a bar: { height, width }. The width can be missing. */
function readBarSize(written) {
  const [, width, height] = /^([\d.]+)x(.+)$/.exec(written ?? '') ?? [];
  if (!width) return { height: readSize(written) };
  return { height: readSize(height), width: readSize(width + height.replace(/^[\d.]+/, '')) };
}

/** One line of a cell: { align, level, size, at }, and text or barcode, which is { kind, isBare, data } */
function readLine(text, at) {
  const [, marks, rest] = MARKS.exec(text);
  const refuseBarcode = () => {
    throw new LayoutError(`Line ${at}: a barcode needs a ] at its end, and a cell of its own: ${rest}`);
  };
  const [, tick, after] = /^(\[ ?\])(?:\s+(.*))?$/s.exec(rest) ?? [];
  const written = tick ? (after ?? '') : rest === '_' ? '' : rest; // free space in a cell is an empty one
  const align = marks.includes('>') ? 'R' : marks.includes('^') ? 'C' : marks.includes('<') ? 'L' : null;
  const isBarcode = STARTS_BARCODE.test(written);
  if (tick && isBarcode) refuseBarcode();
  const level = marks.includes('~') ? SMALL : (/#+/.exec(marks)?.[0].length ?? 0);
  const size = readSize(/#(\d\S*|max)/.exec(marks)?.[1]);
  const line = { align, level, at, ...(size && { size }) };
  if (tick) return { ...line, text: written.replaceAll('&gt;', '>'), isTick: true };
  const [, before, isForm] = /^(.*?)(\s*_{3,})?$/s.exec(written);
  if (isForm && isBarcode) refuseBarcode();
  if (isForm) return { ...line, text: before.replaceAll('&gt;', '>'), isForm: true };
  const content = written.replaceAll('&gt;', '>');
  const [, kind, high, bare, data] = /^\[([a-z][a-z\d-]*)(?::(\S+))?( bare)? (.+)\]$/i.exec(content) ?? [];
  if (!kind && isBarcode) refuseBarcode();
  if (!kind || !Object.hasOwn(KINDS, kind.toLowerCase())) {
    if (/^\[(?:qr|code|ean|upc|gs1|itf|pdf|data|aztec)[\w-]*(?::\S+)? /i.test(content)) {
      throw new LayoutError(`Line ${at}: there is no barcode ${kind}. Use one of ${Object.keys(KINDS).join(', ')}`);
    }
    return { ...line, text: content };
  }
  if (high !== undefined && !/^(?!0+(?:\.0+)?[a-z])\d+(?:\.\d+)?[mc]m$/i.test(high)) {
    throw new LayoutError(`Line ${at}: a barcode needs its size in mm, such as [${kind}:20mm ${data}]`);
  }
  const barcode = { kind: kind.toLowerCase(), isBare: !!bare, data: data.trim() };
  return { ...line, size: readSize(high), barcode };
}

/** The lines of a cell. One without a mark is as large as the one above it, as in a title of two lines. */
function readCell(text, at) {
  const lines = text.split(/<br ?\/?>/i).map((line) => readLine(line, at));
  lines.forEach((line, i) => {
    const before = lines[i - 1];
    if (!before?.text || line.barcode || line.isForm || line.isTick || line.level || line.align) return;
    Object.assign(line, { level: before.level, align: before.align }, before.size && { size: before.size });
  });
  return lines;
}

/**
 * Calls split(line), which returns its parts, so that it does not see the data of barcodes. They are in the parts again, and
 * so are the sizes after # and !, which it sees as \x01.
 */
function splitAround(line, split) {
  const barcodes = [];
  const sizes = [];
  const hidden = line
    .replaceAll('\x01', '')
    .replace(BARCODE, (barcode) => `[\0${barcodes.push(barcode) - 1}]`)
    .replace(SIZED, (size) => (sizes.push(size), '\x01'));
  return split(hidden).map((part) =>
    part.replace(/\x01/g, () => sizes.shift()).replace(/\[\0(\d+)\]/g, (mark, i) => barcodes[i] ?? mark)
  );
}

/** A name and its larger value on one line, such as > Total weight ## 804 kg. Both are at the side of the name. */
function splitName(cell) {
  const [, side = '', name, value] =
    /^(\s*[>^]\s*)?([^[<]*?[^\s>^~#!\x01[<][^[<]*?)\s+(#{2,3}\x01?\s+[^\s#].*)$/s.exec(cell) ?? [];
  return name ? [side + name, side + value] : [cell];
}

/** The cells of a row without lines around them. A > after a text starts a cell of its own, also without a | before it. */
const splitRight = (cell) => {
  const [, before, after] = /^([^[]*?[^\s>^#!\x01][^[]*?)\s+(>\s.*)$/s.exec(cell) ?? [];
  return before ? [before, after] : [cell];
};

const START = /(?:^|<br ?\/?>)[#>^~<!\s\x01]*$/i; // of a line of a cell, with its marks
const NEXT = /\s(?:>|#{2,3}\x01?|#\x01)$/; // a mark for what follows it, such as the > in Lot > 604182

/** The parts of a cell before each square to tick. The marks before one stay with it. */
function splitTicks(cell) {
  const parts = [''];
  for (const piece of cell.split(/(?<=\S)\s+(?=\[ ?\]\s)/)) {
    const before = parts.at(-1);
    const [mark = ''] = START.test(before) ? [] : (NEXT.exec(before) ?? []);
    if (START.test(before)) parts[parts.length - 1] += ` ${piece}`;
    else {
      parts[parts.length - 1] = before.slice(0, before.length - mark.length);
      parts.push(`${mark} ${piece}`);
    }
  }
  return parts;
}

/** The parts between the | of a row, of which the first and the last one can be empty. */
const splitParts = (line) =>
  ` ${line} `
    .split(/\s\|(?=\s)|(?<=_{3})\s+(?=[^\s_|])/)
    .flatMap(splitTicks)
    .map((part) => part.trim());

const splitCells = (line) => {
  const cells = splitAround(line, (hidden) => splitParts(hidden).flatMap(splitRight).flatMap(splitName));
  // Marks alone before a bar, as in # | ! HOT, belong to it
  const isMark = cells.length > 1 && ONLY_MARKS.test(cells[0]) && BAR.test(cells[1]);
  return isMark ? [cells.slice(0, 2).join(' '), ...cells.slice(2)] : cells;
};

/** The cells of a table row, without the | at both ends */
const splitRow = (line) => splitAround(line, (hidden) => hidden.replace(/^\||\|$/g, '').split('|'));
const TABLE = /^(!\s*)?(\|.+\|)$/; // with a ! before it, all of its cells are black

const isRuler = (cells) => cells.every((cell) => /^\s*:?-+:?\s*$/.test(cell));

/** A bar is mostly a heading, so its texts are large and centred if nothing else is said */
function styleBar({ blocks }) {
  const cells = blocks.flatMap(({ rows = [] }) => rows.flatMap((row) => (row.length === 1 ? row : [])));
  for (const line of cells.flat()) line.align ??= 'C';
  if (blocks.length === 1 && cells.length === 1 && cells[0].length === 1) cells[0][0].level ||= 2;
}

/** What a row with one text or barcode has, or undefined */
const onlyOf = ({ type, rows }) =>
  type === 'row' && rows.length === 1 && rows[0].length === 1 ? rows[0][0][0] : undefined;

/** What a row takes from the one above it: a value is centred as its name is, and next to a barcode, _ is only a gap */
function joinRows(blocks) {
  blocks.forEach((block, i) => {
    const [before, after] = [blocks[i - 1], blocks[i + 1]].map((each) => each && onlyOf(each));
    if (block.type === 'space') block.isGap = !!before?.barcode || !!after?.barcode;
    const own = onlyOf(block);
    if (own?.barcode && !own.align && [before, after].some((each) => each?.align === 'C')) own.align = 'C';
    if (own && !own.align && before?.align === 'C' && before.level === SMALL && own.level > 0 && own.level < SMALL)
      own.align = 'C';
  });
}

/** The size of a bar as it was written */
const sizeOfBar = (text) => {
  const [, , alone, before] = BAR.exec(text);
  return alone ?? before;
};

/** Whether only the first cell of a row is black, because its bar is not as wide as the label */
const isBlackCell = (text) => /x|max/.test(sizeOfBar(text) ?? '') && splitAround(text, splitParts).length > 1;

/** lines: [{ text, at }]. Returns the blocks of a label or a column. */
function readBlocks(lines, depth = 0) {
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const { at } = lines[i];
    const [, widths] = WIDTHS.exec(lines[i].text) ?? [];
    const text = widths ? '{' : lines[i].text;
    const last = blocks.at(-1);
    const isTable = TABLE.test(text);
    if (!text) continue;
    if (text === '---' || text === '***') blocks.push({ type: 'rule', isThick: text === '***' });
    else if (text === '_') blocks.push({ type: 'space' });
    else if (BAR.test(text) && !isTable && !isBlackCell(text)) {
      const [, before] = BAR.exec(text);
      const written = sizeOfBar(text);
      const isNext = last?.type === 'bar' && last.end === i - 1 && !written;
      const align = /\^/.test(before) ? 'C' : />/.test(before) ? 'R' : /</.test(before) ? 'L' : 'C';
      const bar = isNext ? last : { type: 'bar', blocks: [], align, ...readBarSize(written) };
      if (!isNext) blocks.push(bar);
      bar.end = i;
      bar.blocks.push(...readBlocks([{ text: text.replace(BAR, '$1'), at }], depth + 1));
    } else if (Object.hasOwn(CLOSING, text)) {
      if (depth === MAX_DEPTH) throw new LayoutError(`Line ${at}: there are too many columns or boxes in each other`);
      const start = i;
      const parts = [[]];
      const divided = [];
      let open = 1;
      while (open) {
        const next = lines[++i];
        if (!next) throw new LayoutError(`Line ${at}: the ${text} has no ${CLOSING[text]}`);
        if (next.text === text || (text === '{' && WIDTHS.test(next.text))) open++;
        if (next.text === CLOSING[text]) open--;
        if (text === '{' && open === 1 && /^\|\|?$/.test(next.text)) {
          divided.push(next.text === '||' || !!lines[start].isDivided);
          parts.push([]);
        } else if (open) parts.at(-1).push(next);
      }
      const weights = widths?.match(/\d+/g).map(Number);
      if (
        weights &&
        (parts.length > 1 || weights.includes(0)) &&
        (weights.length !== parts.length || weights.includes(0))
      ) {
        throw new LayoutError(`Line ${at}: there are ${parts.length} columns, but other widths than that`);
      }
      const inside = parts.map((part) => readBlocks(part, depth + 1));
      // A QR code alone in the last column stands at the edge of the label
      const [lowest, ...more] = inside.at(-1);
      const line = !more.length && lowest && onlyOf(lowest);
      if (line?.barcode && KINDS[line.barcode.kind].isSquare) line.align ??= 'R';
      if (parts.length === 1 && text === '{') {
        // Widths around a table alone are those of its columns
        const [table] = inside[0];
        if (weights && (inside[0].length !== 1 || table.count !== weights.length)) {
          throw new LayoutError(
            `Line ${at}: without a | the widths are for one table with as many columns, and nothing else`
          );
        }
        if (weights) table.weights ??= weights;
        blocks.push(...inside[0]);
        continue;
      }
      blocks.push(
        text === '{'
          ? { type: 'columns', divided, weights, parts: inside }
          : { type: 'box', isThick: text === '[[', blocks: inside[0] }
      );
    } else if (isTable) {
      const [, mark, row] = TABLE.exec(text);
      const cells = splitRow(row);
      const isNew = last?.type !== 'table' || last.end !== i - 1 || last.count !== cells.length;
      const table = isNew ? { type: 'table', rows: [], count: cells.length, weights: null, sides: [] } : last;
      if (isNew) blocks.push(table);
      table.end = i;
      if (isRuler(cells)) {
        table.weights = cells.map((cell) => cell.trim().length);
        table.sides = cells.map((cell) => ({ '-:': 'R', ':-': 'L', '::': 'C' })[cell.trim()[0] + cell.trim().at(-1)]);
      } else
        table.rows.push(
          cells.map((cell) => {
            const isBlack = !!mark || BLACK_CELL.test(cell);
            return readCell(isBlack ? cell.replace(BLACK_CELL, '$1') : cell, at).map((line) => ({ ...line, isBlack }));
          })
        );
    } else if (/^(?:\}|\]\]?|\|\|?)$/.test(text)) {
      throw new LayoutError(`Line ${at}: this ${text} does not belong to a { or [`);
    } else {
      const written = BAR.test(text) ? splitAround(text, splitParts) : splitCells(text);
      if (written.some((cell) => BAR.test(cell))) {
        const inside = written.map((cell) => readBlocks([{ text: cell, at }], depth + 1)); // a bar beside a text
        blocks.push({ type: 'columns', divided: inside.slice(1).map(() => false), parts: inside });
        continue;
      }
      const cells = written.map((cell) => readCell(cell, at));
      const [[first]] = cells;
      const [, bullet] = (cells.length === 1 && /^-\s+(\S.*)$/s.exec(first.text ?? '')) || [];
      if (bullet && !NEGATIVE.test(bullet) && !first.isTick && !first.isForm)
        Object.assign(first, { text: bullet, isTick: true, isBullet: true });
      // Rows with as many cells share their columns, so that the values stand below each other
      const isNext = last?.type === 'row' && cells.length > 1 && last.rows[0].length === cells.length;
      if (isNext) last.rows.push(cells);
      else blocks.push({ type: 'row', rows: [cells] });
    }
  }
  joinRows(blocks);
  for (const block of blocks) {
    if (block.type === 'bar') styleBar(block);
    if (block.type !== 'table') continue;
    if (!block.rows.length) throw new LayoutError('A table needs a row with texts');
  }
  return blocks;
}

const NEXT_LABEL = /[^\S\n]*={3,}[^\S\n]*(?:\n|$)/y;

/**
 * The lines of each label as [{ text, isDivided, at, line }], where line is as it was written, with its end. The CSV after
 * @data can have === in quotes. findTableEnd(text, NEXT_LABEL) tells where it ends, see ../designer/csv.mjs.
 */
function splitLabels(layout, findTableEnd = () => 0) {
  const labels = [[]];
  let start = 0; // of the line
  let tableEnd = 0;
  layout.split(/(?<=\n)/).forEach((line, i) => {
    const text = line.trim();
    const isInTable = start < tableEnd;
    start += line.length;
    if (!isInTable && /^={3,}$/.test(text)) return labels.push([]);
    if (!isInTable && text === '@data') tableEnd = start + findTableEnd(layout.slice(start), NEXT_LABEL);
    const [, open] = /^(\{.*?)\s*\|\|$/.exec(text) ?? []; // { || divides all of its columns
    return labels.at(-1).push({ text: open ?? text, isDivided: !!open, at: i + 1, line });
  });
  return labels;
}

const findData = (lines) => lines.findIndex(({ text }) => text === '@data');

/**
 * The labels of a layout, which have === between them, as [{ blocks, isSideways, data, at }]. data is the CSV after @data, which is in
 * the line at, if there is one.
 */
function parseLayout(layout, findTableEnd) {
  const labels = splitLabels(layout, findTableEnd);
  // A table can also stand before its label, with a === between them
  labels.forEach((lines, i) => {
    const next = labels[i + 1];
    if (lines.find(({ text }) => text)?.text !== '@data' || !next || findData(next) >= 0) return;
    next.push(...lines.splice(0));
  });
  const written = labels.filter((lines) => lines.some(({ text }) => text));
  if (!written.length) throw new LayoutError('The layout is empty');
  return written.map((all) => {
    const first = all.findIndex(({ text }) => text);
    const isSideways = /^@sideways$/i.test(all[first].text);
    const lines = isSideways ? all.slice(first + 1) : all;
    const start = findData(lines);
    if (start < 0) return { blocks: readBlocks(lines), isSideways };
    const data = lines.slice(start + 1).map(({ line }) => line);
    return {
      blocks: readBlocks(lines.slice(0, start)),
      isSideways,
      data: data.join('').replace(/\r?\n$/, ''),
      at: lines[start].at,
    };
  });
}

/** The texts of a layout that are at the right because of a > after another text, and that could be meant to be printed. */
const findSplit = (layout, findTableEnd) =>
  splitLabels(layout, findTableEnd)
    .flatMap((lines) => (findData(lines) < 0 ? lines : lines.slice(0, findData(lines))))
    .flatMap(({ text }) => {
      if (/^\|.*\|$/.test(text)) return [];
      const after = splitAround(text, (hidden) => splitParts(hidden).flatMap((cell) => splitRight(cell).slice(1)));
      return after.filter((each) => /^>\s+[^#~^>[]/.test(each));
    });

/** The sizes of bars that could also be a part of their text, such as 20mm in !20mm pipe */
const findSizes = (layout, findTableEnd) =>
  splitLabels(layout, findTableEnd)
    .flatMap((lines) => (findData(lines) < 0 ? lines : lines.slice(0, findData(lines))))
    .filter(({ text }) => !TABLE.test(text))
    .flatMap(({ text }) => splitCells(text))
    .flatMap((cell) => {
      const [match, , alone = '', size = ''] = BAR.exec(cell) ?? [];
      const isText = size && !/^[#~^<>]/.test(cell.slice(match.length));
      return isText || /^[^x]*[m%]$/i.test(alone) ? [`!${alone || size}`] : [];
    });

module.exports = { LayoutError, SMALL, findSizes, findSplit, parseLayout };
