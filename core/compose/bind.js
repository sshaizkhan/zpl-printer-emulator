/**
 * Puts the values of a table into the labels of a parsed layout. What each part is has been decided before, so a value is
 * only printed, also if it looks like a barcode or another part of a layout.
 */
const { readBarcode } = require('./barcodes');
const { LayoutError, parseLayout } = require('./parse');

const NOT_USED = 'There is data, but the layout has no {column} of it';
const PLACEHOLDER = /\{([^{}\n]+)\}/g;

/** What is wrong with the values of a layout, and not with the layout */
class DataError extends LayoutError {
  subject = 'data';
}

/** More labels than the caller allows */
class TooManyLabels extends LayoutError {}

const plain = (name) => name.trim().toLowerCase();
const namesIn = (text) => Array.from(text.matchAll(PLACEHOLDER), ([, name]) => name);

/** Throws if two columns have the same name for a {column}, which ignores capital letters and spaces around it. */
function checkColumns(columns) {
  const places = new Map();
  for (const [i, name] of columns.entries()) {
    const first = places.get(plain(name));
    if (first !== undefined) {
      const names = `${JSON.stringify(columns[first])} and ${JSON.stringify(name)}`;
      throw new DataError(`columns ${first + 1} and ${i + 1} have the same name, ${names}. Give each its own`);
    }
    places.set(plain(name), i);
  }
}

/** Calls change(line) for each line of each cell, which returns the lines in its place. */
const mapLines = (blocks, change) =>
  blocks.map((block) => ({
    ...block,
    ...(block.rows && { rows: block.rows.map((row) => row.map((cell) => cell.flatMap(change))) }),
    ...(block.parts && { parts: block.parts.map((part) => mapLines(part, change)) }),
    ...(block.blocks && { blocks: mapLines(block.blocks, change) }),
  }));

/** All lines of all cells */
const linesOf = (blocks) =>
  blocks.flatMap(({ rows = [], parts = [], blocks: inside = [] }) => [
    ...rows.flat(2),
    ...[...parts, inside].flatMap(linesOf),
  ]);

const templateOf = ({ text, barcode }) => text ?? barcode.data;

/**
 * The blocks with what is printed. value(name) is the value of a {column}, or there is none to fill in. twins has the texts
 * and barcodes of all labels at the place of a line, by its template, so that all can have the same sizes and places.
 */
function fill(blocks, value, row, twins = new Map()) {
  const join = (line, name, each) => {
    if (!value) return { ...line, [name]: each };
    if (!twins.has(line)) twins.set(line, []);
    twins.get(line).push(each);
    return { ...line, [name]: each, twins: twins.get(line) };
  };
  const filled = mapLines(blocks, (line) => {
    const template = templateOf(line);
    const isFilled = value && namesIn(template).length > 0;
    const data = isFilled ? template.replace(PLACEHOLDER, (_, name) => value(name)) : template;
    if (!line.barcode) {
      const texts = data.split(/\r\n?|\n/); // a value can have several lines
      return texts.length > 1 ? texts.map((text) => ({ ...line, text })) : join(line, 'text', data);
    }
    try {
      return join(line, 'barcode', readBarcode(line.barcode.kind, data, line.barcode));
    } catch (err) {
      if (isFilled) throw new DataError(`row ${row}: ${err.message} (line ${line.at} of the layout)`);
      throw new LayoutError(`Line ${line.at}: ${err.message}`);
    }
  });
  return value ? hideEmpty(blocks, filled) : filled;
}

/** Hides the boxes and bars that are only there for values which a label does not have. They keep their place. */
const hideEmpty = (blocks, filled) =>
  filled.map((block, i) => {
    const { type, parts, blocks: inside } = block;
    if (parts) return { ...block, parts: parts.map((part, k) => hideEmpty(blocks[i].parts[k], part)) };
    if (!inside) return block;
    const isValue = inside.every(({ rows }) => rows && rows.flat(2).every((line) => !line.isForm && !line.isTick));
    const isHidden = isValue && inside.every(({ type: each }) => each === 'row') && isBlank(inside);
    const hadText = linesOf(blocks[i].blocks).some((line) => templateOf(line).trim());
    return {
      ...block,
      isHidden: type !== 'columns' && isHidden && hadText,
      blocks: hideEmpty(blocks[i].blocks, inside),
    };
  });

/** Whether nothing of these blocks is printed. A table, box, bar or line is, also without a text. */
const isBlank = (blocks) =>
  blocks.every(({ type, rows, parts, divided, isHidden }) => {
    if (type === 'space' || isHidden) return true;
    if (type === 'columns') return !divided.includes(true) && parts.every(isBlank);
    return (
      type === 'row' &&
      rows.flat(2).every(({ barcode, text, isForm, isTick }) => !barcode && !isForm && !isTick && !text.trim())
    );
  });

/** Throws what is wrong with a label. Its row tells more than its number, if it has one. */
function refuse({ row }, number, message) {
  if (row) throw new DataError(`row ${row}: ${message}`);
  throw new LayoutError(`Label ${number}: ${message}`);
}

/** A printer leaves out a label without anything on it. Then those after it would stand for the wrong rows. */
const refuseBlank = (label, number) =>
  refuse(
    label,
    number,
    label.row ? 'its label would be empty, because it has no value for it' : 'there is nothing on it'
  );

/** The rows after the @data of a part, or the shared ones. Tells which table is wrong if there are several. */
function rowsOf({ data, at }, shared, readRows, isOne) {
  if (data === undefined) return shared ?? [];
  try {
    const rows = readRows(data);
    checkColumns(Object.keys(rows[0]));
    return rows;
  } catch (err) {
    if (!isOne && err instanceof Error) err.message += ` (@data in line ${at} of the layout)`;
    throw err;
  }
}

/** The names of the columns as they are in the rows, by their plain name. Throws if the part has one that is not there. */
function findColumns(names, rows) {
  const columns = new Map(Object.keys(rows[0]).map((name) => [plain(name), name]));
  const unknown = names.find((name) => !columns.has(plain(name)));
  if (unknown) throw new LayoutError(`There is no column for {${unknown}} in the data`);
  return columns;
}

/**
 * The labels of a layout, filled in with the rows of a table, which are [{ column: value }]. They are those after the
 * @data of a label, which readRows(csv) reads, or rows for the labels without it. Labels without a {column} are there
 * once. findTableEnd tells where such a table ends, see parse.js. most is how many there may be. Returns
 * [{ blocks, group, isSideways, row }]. Those of a group only differ in their data, and row is the number of theirs.
 */
function bindLayout(layout, rows, { most = Infinity, readRows, findTableEnd } = {}) {
  if (rows?.length) checkColumns(Object.keys(rows[0]));
  const parsed = parseLayout(layout, findTableEnd);
  const isOne = parsed.filter(({ data }) => data !== undefined).length === 1;
  const parts = parsed.map((part) => {
    const names = linesOf(part.blocks).map(templateOf).flatMap(namesIn);
    const own = rowsOf(part, rows, readRows, isOne);
    if (part.data !== undefined && !names.length) throw new LayoutError(NOT_USED);
    return { ...part, names, rows: names.length ? own : [] };
  });
  if (rows?.length && parts.every((part) => !part.rows.length)) throw new LayoutError(NOT_USED);
  const count = parts.reduce((total, part) => total + (part.rows.length || 1), 0);
  if (count > most) throw new TooManyLabels(`There are ${count} labels, and at most ${most} are allowed in one call`);

  const labels = parts.flatMap((part, group) => {
    const { isSideways } = part;
    if (!part.rows.length) return [{ blocks: fill(part.blocks), group, isSideways }];
    const columns = findColumns(part.names, part.rows);
    const twins = new Map();
    return part.rows.map((values, i) => {
      const value = (name) => String(values[columns.get(plain(name))] ?? '');
      return { blocks: fill(part.blocks, value, i + 1, twins), group, isSideways, row: i + 1 };
    });
  });
  for (const [i, label] of labels.entries()) if (isBlank(label.blocks)) refuseBlank(label, i + 1);
  return labels;
}

module.exports = { DataError, TooManyLabels, bindLayout, checkColumns, linesOf, mapLines, refuse, refuseBlank };
