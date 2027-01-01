/**
 * Reads the short layout of a label, which tells what is where but no positions or sizes. docs/layout.md has all of it.
 * Each line is a row, from top to bottom:
 *
 *   # Title | > ## right        cells next to each other. # is the largest text, then ##, ### and none. > is right, ^ centred
 *   Lot<br>## 604182            several lines in one cell
 *   | Width | 150 cm |          a table with lines around its cells. A row such as |--|-----:| sets widths and sides
 *   ---                         a line over the full width
 *   [code128 ABC-1]             a barcode
 *   {  left rows  |  right rows  }   each on a line of its own: columns with rows. || draws a line between them
 */
const { KINDS, readBarcode } = require('./barcodes');

const MAX_DEPTH = 4; // of columns in columns

/** What is wrong with a layout, for the person or agent that wrote it */
class LayoutError extends Error {}

function readLine(text, at, fill) {
  const [, side, marks, written] = /^\s*([>^](?=\s))?\s*(#{1,3}(?=\s))?\s*(.*?)\s*$/s.exec(text);
  const line = { align: { '>': 'R', '^': 'C' }[side] ?? null, level: marks ? marks.length : 0 };
  const content = fill(written);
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
    if (text === '---') blocks.push({ type: 'rule' });
    else if (text === '{') {
      if (depth === MAX_DEPTH) throw new LayoutError(`Line ${at}: there are too many columns in columns`);
      const parts = [[]];
      const divided = [];
      let open = 1;
      while (open) {
        const next = lines[++i];
        if (!next) throw new LayoutError(`Line ${at}: the { has no }`);
        if (next.text === '{') open++;
        if (next.text === '}') open--;
        if (open === 1 && /^\|\|?$/.test(next.text)) {
          divided.push(next.text === '||');
          parts.push([]);
        } else if (open) parts.at(-1).push(next);
      }
      blocks.push({ type: 'columns', divided, parts: parts.map((part) => readBlocks(part, fill, depth + 1)) });
    } else if (/^\|.*\|$/.test(text) && text.length > 2) {
      const cells = splitRow(text);
      const isNew = last?.type !== 'table' || last.end !== i - 1;
      const table = isNew ? { type: 'table', rows: [], weights: null, sides: [] } : last;
      if (isNew) blocks.push(table);
      table.end = i;
      if (isRuler(cells)) {
        table.weights = cells.map((cell) => cell.trim().length);
        table.sides = cells.map((cell) => ({ '-:': 'R', ':-': 'L', '::': 'C' })[cell.trim()[0] + cell.trim().at(-1)]);
      } else table.rows.push(cells.map((cell) => readCell(cell, at, fill)));
    } else if (/^[{}]$|^\|\|?$/.test(text)) throw new LayoutError(`Line ${at}: this ${text} does not belong to a {`);
    else {
      const cells = text.split(/\s\|\s/).map((cell) => readCell(cell, at, fill));
      // Rows with as many cells share their columns, so that the values stand below each other
      const isNext = last?.type === 'row' && cells.length > 1 && last.rows[0].length === cells.length;
      if (isNext) last.rows.push(cells);
      else blocks.push({ type: 'row', rows: [cells] });
    }
  }
  for (const block of blocks) {
    if (block.type !== 'table') continue;
    const count = Math.max(...block.rows.map((row) => row.length), 0);
    if (!count) throw new LayoutError('A table needs a row with texts');
    for (const row of block.rows) while (row.length < count) row.push(readCell('', 0, fill));
    if (block.weights?.length !== count) block.weights = null;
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

module.exports = { LayoutError, parseLayout };
