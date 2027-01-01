/**
 * Puts the values of a table into the labels of a parsed layout. What each part is has been decided before, so a value is
 * only printed, also if it looks like a barcode or another part of a layout.
 */
const { readBarcode } = require('./barcodes');
const { LayoutError, parseLayout } = require('./parse');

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

/** The blocks with what is printed. value(name) is the value of a {column}, or there is none to fill in. */
function fill(blocks, value, row) {
  return mapLines(blocks, (line) => {
    const template = templateOf(line);
    const isFilled = value && namesIn(template).length > 0;
    const data = isFilled ? template.replace(PLACEHOLDER, (_, name) => value(name)) : template;
    if (!line.barcode) return data.split(/\r\n?|\n/).map((text) => ({ ...line, text })); // a value can have several lines
    try {
      return { ...line, barcode: readBarcode(line.barcode.kind, data, line.barcode) };
    } catch (err) {
      if (isFilled) throw new DataError(`row ${row}: ${err.message} (line ${line.at} of the layout)`);
      throw new LayoutError(`Line ${line.at}: ${err.message}`);
    }
  });
}

/** Whether nothing of these blocks is printed. A table, box, bar or line is, also without a text. */
const isBlank = (blocks) =>
  blocks.every(({ type, rows, parts, divided }) => {
    if (type === 'space') return true;
    if (type === 'columns') return !divided.includes(true) && parts.every(isBlank);
    return type === 'row' && rows.flat(2).every(({ barcode, text }) => !barcode && !text.trim());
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

/**
 * The labels of a layout, filled in with the rows of a table, which are [{ column: value }]. Labels without a {column}
 * are there once. most is how many there may be. Returns [{ blocks, group, row }]. Those of a group only differ in their
 * data, and row is the number of theirs.
 */
function bindLayout(layout, rows, { most = Infinity } = {}) {
  const parts = parseLayout(layout).map((blocks) => ({
    blocks,
    names: linesOf(blocks).map(templateOf).flatMap(namesIn),
  }));
  const hasData = rows?.length > 0;
  const columns = new Map();
  if (hasData) {
    const names = Object.keys(rows[0]);
    checkColumns(names);
    for (const name of names) columns.set(plain(name), name);
    const unknown = parts.flatMap(({ names: inside }) => inside).find((name) => !columns.has(plain(name)));
    if (unknown) throw new LayoutError(`There is no column for {${unknown}} in the data`);
    if (parts.every(({ names: inside }) => !inside.length))
      throw new LayoutError('There is data, but the layout has no {column} of it');
  }
  const isRepeated = ({ names }) => hasData && names.length > 0;
  const count = parts.reduce((total, part) => total + (isRepeated(part) ? rows.length : 1), 0);
  if (count > most) throw new TooManyLabels(`There are ${count} labels, and at most ${most} are allowed in one call`);

  const labels = parts.flatMap((part, group) => {
    if (!isRepeated(part)) return [{ blocks: fill(part.blocks), group }];
    return rows.map((values, i) => {
      const value = (name) => String(values[columns.get(plain(name))] ?? '');
      return { blocks: fill(part.blocks, value, i + 1), group, row: i + 1 };
    });
  });
  for (const [i, label] of labels.entries()) if (isBlank(label.blocks)) refuseBlank(label, i + 1);
  return labels;
}

module.exports = { DataError, TooManyLabels, bindLayout, checkColumns, linesOf, refuse, refuseBlank };
