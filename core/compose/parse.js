/**
 * Reads the short layout of a label, which tells what is where but no positions or sizes. docs/layout.md has all of it.
 * Each line is a row, from top to bottom:
 *
 *   # Title | > ## right        cells next to each other. # is the largest text, then ##, ### and none. > is right, ^ centred
 *   Lot<br>## 604182            several lines in one cell
 *   | Width | 150 cm |          a table with lines around its cells. A row such as |--|-----:| sets widths and sides
 *   ! Title                     white on a black bar. Such rows below each other share the bar
 *   ---  and  ***               a line over the full width, and a thick one
 *   [code128 ABC-1]             a barcode
 *   _                           free space, for writing by hand
 *   {  left rows  |  right rows  }   each on a line of its own: columns with rows. || draws a line between them
 *   [  rows  ]                  each on a line of its own: a box around rows. [[ and ]] draw a thick one
 */
const { KINDS, readBarcode } = require('./barcodes');

const MAX_DEPTH = 6; // of columns and boxes in each other
const CLOSING = { '{': '}', '[': ']', '[[': ']]' };

/** What is wrong with a layout, for the person or agent that wrote it */
class LayoutError extends Error {}

function readLine(text, at, fill) {
  // The marks can be in any order
  const [, marks, written] = /^\s*((?:(?:[>^]|#{1,3})\s+)*)(.*?)\s*$/s.exec(text);
  const align = marks.includes('>') ? 'R' : marks.includes('^') ? 'C' : null;
  const line = { align, level: /#+/.exec(marks)?.[0].length ?? 0 };
  const content = fill(written.replaceAll('&gt;', '>'));
  const [, kind, bare, data] = /^\[([a-z][a-z\d-]*)( bare)? (.+)\]$/i.exec(content) ?? [];
  if (!kind || !KINDS[kind.toLowerCase()]) {
    if (/^\[(?:qr|code|ean|upc|gs1|itf|pdf|data|aztec)[\w-]* /i.test(content)) {
      throw new LayoutError(`Line ${at}: there is no barcode ${kind}. Use one of ${Object.keys(KINDS).join(', ')}`);
    }
    return { ...line, text: content };
  }
  try {
    return { ...line, barcode: readBarcode(kind.toLowerCase(), data, { isBare: !!bare }) };
  } catch (err) {
    throw new LayoutError(`Line ${at}: ${err.message}`);
  }
}

const readCell = (text, at, fill) => text.split(/<br ?\/?>/i).map((line) => readLine(line, at, fill));

/** The cells of a row without lines around them. A > after a text starts a cell of its own, also without a | before it. */
const splitCells = (line) =>
  line.split(/\s\|\s/).flatMap((cell) => {
    const [, before, after] = /^([^[]*?[^\s>^#][^[]*?)\s+(>\s.*)$/s.exec(cell) ?? [];
    return before ? [before, after] : [cell];
  });

/** The cells of a table row, without the | at both ends */
const splitRow = (line) => line.replace(/^\||\|$/g, '').split('|');

const isRuler = (cells) => cells.every((cell) => /^\s*:?-+:?\s*$/.test(cell));

/** lines: [{ text, at }]. fill(text) changes what is printed. Returns the blocks of a label or a column. */
function readBlocks(lines, fill, depth = 0) {
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const { text, at } = lines[i];
    const last = blocks.at(-1);
    if (!text) continue;
    if (text === '---' || text === '***') blocks.push({ type: 'rule', isThick: text === '***' });
    else if (text === '_') blocks.push({ type: 'space' });
    else if (/^! +\S/.test(text)) {
      const isNext = last?.type === 'bar' && last.end === i - 1;
      const bar = isNext ? last : { type: 'bar', blocks: [] };
      if (!isNext) blocks.push(bar);
      bar.end = i;
      bar.blocks.push(...readBlocks([{ text: text.slice(1).trim(), at }], fill, depth + 1));
    } else if (CLOSING[text]) {
      if (depth === MAX_DEPTH) throw new LayoutError(`Line ${at}: there are too many columns or boxes in each other`);
      const parts = [[]];
      const divided = [];
      let open = 1;
      while (open) {
        const next = lines[++i];
        if (!next) throw new LayoutError(`Line ${at}: the ${text} has no ${CLOSING[text]}`);
        if (next.text === text) open++;
        if (next.text === CLOSING[text]) open--;
        if (text === '{' && open === 1 && /^\|\|?$/.test(next.text)) {
          divided.push(next.text === '||');
          parts.push([]);
        } else if (open) parts.at(-1).push(next);
      }
      const inside = parts.map((part) => readBlocks(part, fill, depth + 1));
      blocks.push(
        text === '{'
          ? { type: 'columns', divided, parts: inside }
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
      } else table.rows.push(cells.map((cell) => readCell(cell, at, fill)));
    } else if (/^(?:\}|\]\]?|\|\|?)$/.test(text)) {
      throw new LayoutError(`Line ${at}: this ${text} does not belong to a { or [`);
    } else {
      const cells = splitCells(text).map((cell) => readCell(cell, at, fill));
      // Rows with as many cells share their columns, so that the values stand below each other
      const isNext = last?.type === 'row' && cells.length > 1 && last.rows[0].length === cells.length;
      if (isNext) last.rows.push(cells);
      else blocks.push({ type: 'row', rows: [cells] });
    }
  }
  for (const block of blocks) {
    if (block.type !== 'table') continue;
    if (!block.rows.length) throw new LayoutError('A table needs a row with texts');
  }
  return blocks;
}

/**
 * The labels of a layout, which have === between them, as [{ text, read }]. read(fill) returns the blocks of a label.
 * fill(text) changes what is printed, such as a name in place of {name}.
 */
function parseLayout(layout) {
  const labels = [[]];
  layout.split(/\r?\n/).forEach((line, i) => {
    if (/^={3,}$/.test(line.trim())) labels.push([]);
    else labels.at(-1).push({ text: line.trim(), at: i + 1 });
  });
  const written = labels.filter((lines) => lines.some(({ text }) => text));
  if (!written.length) throw new LayoutError('The layout is empty');
  return written.map((lines) => ({
    text: lines.map(({ text }) => text).join('\n'),
    read: (fill = (text) => text) => readBlocks(lines, fill),
  }));
}

/** The texts of a layout that are at the right because of a > after another text. It could also be meant to be printed. */
const findSplit = (layout) =>
  layout.split(/\r?\n/).flatMap((line) => {
    if (/^\s*\|.*\|\s*$/.test(line)) return [];
    return line.split(/\s\|\s/).flatMap((cell) => splitCells(cell).slice(1));
  });

module.exports = { LayoutError, findSplit, parseLayout };
