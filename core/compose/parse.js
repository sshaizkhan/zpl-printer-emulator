/**
 * Reads the short layout of a label, which tells what is where but no positions or sizes. docs/layout.md has all of it.
 * What a part is only depends on the layout. A {column} in it stays as it is written, and bind.js puts a value there.
 * Each line is a row, from top to bottom:
 *
 *   # Title | > ## right        cells next to each other. # is the largest text, then ##, ###, none and ~. > is right, ^ centred
 *   Lot<br>## 604182            several lines in one cell
 *   | Width | 150 cm |          a table with lines around its cells. A row such as |--|-----:| sets widths and sides
 *   Name ____                   a text with a line to write on
 *   ! Title                     white on a black bar, centred. Such rows below each other share the bar
 *   ---  and  ***               a line over the full width, and a thick one
 *   [code128 ABC-1]             a barcode
 *   _                           free space, for writing by hand
 *   {  left rows  |  right rows  }   each on a line of its own: columns with rows. || draws a line between them
 *   [  rows  ]                  each on a line of its own: a box around rows. [[ and ]] draw a thick one
 *   @data                       the lines after it are CSV, with a label for each row. {name} is the value of a column
 */
const { KINDS } = require('./barcodes');

const MAX_DEPTH = 6; // of columns and boxes in each other
const SMALL = 4; // the level of a text with ~
// The marks before a text can be in any order. The space after ^ can be missing, and after > before a mark or barcode
const MARKS = /^\s*((?:(?:[><~]|#{1,3})\s+|>(?=[[^#])|\^\s*)*)(.*?)\s*$/s;
const BAR = /^((?:(?:[>^<~]|#{1,3})\s+)*)!\s+(?=\S)/; // the ! can stand after the other marks
const WIDTHS = /^\{\s+(\d+(?:\s*[:|\s]\s*\d+)+)$/; // { 2:1 for columns of which the first is twice as wide
const CLOSING = { '{': '}', '[': ']', '[[': ']]' };

/** What is wrong with a layout, for the person or agent that wrote it */
class LayoutError extends Error {
  subject = 'layout'; // what has to be changed
}

/** One line of a cell: { align, level, at }, and text or barcode, which is { kind, isBare, data } */
function readLine(text, at) {
  const [, marks, written] = MARKS.exec(text);
  const align = marks.includes('>') ? 'R' : marks.includes('^') ? 'C' : marks.includes('<') ? 'L' : null;
  const line = { align, level: marks.includes('~') ? SMALL : (/#+/.exec(marks)?.[0].length ?? 0), at };
  const [, before, isForm] = /^(.*?)(\s*_{3,})?$/s.exec(written);
  if (isForm) return { ...line, text: before.replaceAll('&gt;', '>'), isForm: true };
  const content = written.replaceAll('&gt;', '>');
  const [, kind, bare, data] = /^\[([a-z][a-z\d-]*)( bare)? (.+)\]$/i.exec(content) ?? [];
  if (!kind || !KINDS[kind.toLowerCase()]) {
    if (/^\[(?:qr|code|ean|upc|gs1|itf|pdf|data|aztec)[\w-]* /i.test(content)) {
      throw new LayoutError(`Line ${at}: there is no barcode ${kind}. Use one of ${Object.keys(KINDS).join(', ')}`);
    }
    return { ...line, text: content };
  }
  return { ...line, barcode: { kind: kind.toLowerCase(), isBare: !!bare, data: data.trim() } };
}

const readCell = (text, at) => text.split(/<br ?\/?>/i).map((line) => readLine(line, at));

/** A name and its larger value on one line, such as > Total weight ## 804 kg. Both are at the side of the name. */
function splitName(cell) {
  const [, side = '', name, value] =
    /^(\s*[>^]\s*)?([^[<]*?[^\s>^~#[<][^[<]*?)\s+(#{2,3}\s+[^\s#].*)$/s.exec(cell) ?? [];
  return name ? [side + name, side + value] : [cell];
}

/** The cells of a row without lines around them. A > after a text starts a cell of its own, also without a | before it. */
const splitCells = (line) =>
  line.split(/\s\|\s|(?<=_{3})\s+(?=[^\s_|])/).flatMap((cell) => {
    const [, before, after] = /^([^[]*?[^\s>^#][^[]*?)\s+(>\s.*)$/s.exec(cell) ?? [];
    return (before ? [before, after] : [cell]).flatMap(splitName);
  });

/** The cells of a table row, without the | at both ends */
const splitRow = (line) => line.replace(/^\||\|$/g, '').split('|');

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
    if (own && !own.align && before?.align === 'C' && before.level === SMALL && own.level > 0 && own.level < SMALL)
      own.align = 'C';
  });
}

/** lines: [{ text, at }]. Returns the blocks of a label or a column. */
function readBlocks(lines, depth = 0) {
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const { at } = lines[i];
    const [, widths] = WIDTHS.exec(lines[i].text) ?? [];
    const text = widths ? '{' : lines[i].text;
    const last = blocks.at(-1);
    if (!text) continue;
    if (text === '---' || text === '***') blocks.push({ type: 'rule', isThick: text === '***' });
    else if (text === '_') blocks.push({ type: 'space' });
    else if (BAR.test(text)) {
      const isNext = last?.type === 'bar' && last.end === i - 1;
      const bar = isNext ? last : { type: 'bar', blocks: [] };
      if (!isNext) blocks.push(bar);
      bar.end = i;
      bar.blocks.push(...readBlocks([{ text: text.replace(BAR, '$1'), at }], depth + 1));
    } else if (CLOSING[text]) {
      if (depth === MAX_DEPTH) throw new LayoutError(`Line ${at}: there are too many columns or boxes in each other`);
      const parts = [[]];
      const divided = [];
      let open = 1;
      while (open) {
        const next = lines[++i];
        if (!next) throw new LayoutError(`Line ${at}: the ${text} has no ${CLOSING[text]}`);
        if (next.text === text || (text === '{' && WIDTHS.test(next.text))) open++;
        if (next.text === CLOSING[text]) open--;
        if (text === '{' && open === 1 && /^\|\|?$/.test(next.text)) {
          divided.push(next.text === '||');
          parts.push([]);
        } else if (open) parts.at(-1).push(next);
      }
      const weights = widths?.match(/\d+/g).map(Number);
      if (weights && (weights.length !== parts.length || weights.includes(0))) {
        throw new LayoutError(`Line ${at}: there are ${parts.length} columns, but other widths than that`);
      }
      const inside = parts.map((part) => readBlocks(part, depth + 1));
      // A QR code alone in the last column stands at the edge of the label
      const [lowest, ...more] = inside.at(-1);
      const line = !more.length && lowest && onlyOf(lowest);
      if (line?.barcode && KINDS[line.barcode.kind].isSquare) line.align ??= 'R';
      blocks.push(
        text === '{'
          ? { type: 'columns', divided, weights, parts: inside }
          : { type: 'box', isThick: text === '[[', blocks: inside[0] }
      );
    } else if (/^\|.*\|$/.test(text) && text.length > 2) {
      const cells = splitRow(text);
      const isNew = last?.type !== 'table' || last.end !== i - 1 || last.count !== cells.length;
      const table = isNew ? { type: 'table', rows: [], count: cells.length, weights: null, sides: [] } : last;
      if (isNew) blocks.push(table);
      table.end = i;
      if (isRuler(cells)) {
        table.weights = cells.map((cell) => cell.trim().length);
        table.sides = cells.map((cell) => ({ '-:': 'R', ':-': 'L', '::': 'C' })[cell.trim()[0] + cell.trim().at(-1)]);
      } else table.rows.push(cells.map((cell) => readCell(cell, at)));
    } else if (/^(?:\}|\]\]?|\|\|?)$/.test(text)) {
      throw new LayoutError(`Line ${at}: this ${text} does not belong to a { or [`);
    } else {
      const cells = splitCells(text).map((cell) => readCell(cell, at));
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

/**
 * The labels of a layout, which have === between them, as [{ blocks, data, at }]. data is the CSV after @data, which is in
 * the line at, if there is one.
 */
function parseLayout(layout) {
  const labels = [[]];
  layout.split(/\r?\n/).forEach((line, i) => {
    if (/^={3,}$/.test(line.trim())) labels.push([]);
    else labels.at(-1).push({ text: line.trim(), at: i + 1, line });
  });
  const written = labels.filter((lines) => lines.some(({ text }) => text));
  if (!written.length) throw new LayoutError('The layout is empty');
  return written.map((lines) => {
    const start = lines.findIndex(({ text }) => text === '@data');
    if (start < 0) return { blocks: readBlocks(lines) };
    const data = lines.slice(start + 1).map(({ line }) => line);
    return { blocks: readBlocks(lines.slice(0, start)), data: data.join('\n'), at: lines[start].at };
  });
}

/** The texts of a layout that are at the right because of a > after another text. It could also be meant to be printed. */
const findSplit = (layout) =>
  layout
    .replace(/^@data$[^]*?(?=^===|$(?![^]))/gm, '')
    .split(/\r?\n/)
    .flatMap((line) => {
      if (/^\s*\|.*\|\s*$/.test(line)) return [];
      return line.split(/\s\|\s/).flatMap((cell) => splitCells(cell).slice(1));
    });

module.exports = { LayoutError, SMALL, findSplit, parseLayout };
