/** Reads tables for the variables of a design. */

// The separator that splits the first row into the most columns, outside of quotes
function separatorOf(text) {
  const [first] = text.replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/, 1);
  const count = (separator) => first.split(separator).length;
  return [',', ';', '\t', '|'].reduce((best, separator) => (count(separator) > count(best) ? separator : best));
}

/** CSV from which values would be lost */
export class CsvError extends Error {}

/**
 * All lines of a table, also the empty ones, as [{ values, isQuoted }]. isQuoted: whether a value is in quotes. onLine(i)
 * is called where a line starts that is not in quotes, and stops if it returns true.
 */
function readLines(text, separator, isStrict, onLine = () => false) {
  const lines = [{ values: [], isQuoted: false }];
  let value = '';
  let state = 'plain'; // or open and closed, for a value in quotes
  const fail = (problem) => {
    const before = lines
      .slice(0, -1)
      .filter(({ values, isQuoted }) => values.length > 1 || values[0] || isQuoted).length;
    throw new CsvError(`${before ? `row ${before}` : 'the names of the columns'}: ${problem}`);
  };
  const endValue = () => {
    lines.at(-1).values.push(isStrict && state === 'closed' ? value : value.trim());
    [value, state] = ['', 'plain'];
  };
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (state === 'open') {
      if (character !== '"') value += character;
      else if (text[i + 1] === '"') value += text[++i];
      else state = 'closed';
    } else if (character === '"' && !value.trim() && state === 'plain') {
      [value, state] = ['', 'open'];
      lines.at(-1).isQuoted = true;
    } else if (character === separator) endValue();
    else if (character === '\n') {
      endValue();
      if (onLine(i + 1)) return lines;
      lines.push({ values: [], isQuoted: false });
    } else if (state === 'plain' || !isStrict) value += character;
    else if (character.trim()) fail(`there is ${JSON.stringify(character)} after the end of a value in quotes`);
  }
  if (isStrict && state === 'open') fail('a quote is not closed, so it would take all lines after it');
  endValue();
  return lines;
}

/** The text of a table and its separator, without the line that can tell it */
function readStart(csv) {
  const [start, told] = /^\uFEFF?(?:"?sep=([^\w\r\n])"?[^\S\t\n]*(?:\n|$))?/i.exec(csv);
  const text = csv.slice(start.length);
  return { start: start.length, text, separator: told ?? separatorOf(text) };
}

/** Where a table ends that other text follows: before the first line outside of quotes that matches end, which has the flag y. */
export function findTableEnd(csv, end) {
  const isEnd = (at) => {
    end.lastIndex = at;
    return end.test(csv);
  };
  if (isEnd(0)) return 0;
  const { start, text, separator } = readStart(csv);
  if (isEnd(start)) return start;
  let found = csv.length;
  readLines(text, separator, false, (at) => {
    if (!isEnd(start + at)) return false;
    found = start + at;
    return true;
  });
  return found;
}

/**
 * Read CSV with the names of its columns in the first row, after a line such as sep=; for Excel, if there is one.
 * Returns { columns, rows }, all of them texts.
 *
 * isStrict is for a table that is printed without anyone looking at it. Then it throws a CsvError where a value would be
 * lost: a quote without its end, text after one, or more values than columns. Quoted values keep the spaces at their
 * ends, and a row without any value stays, unless it is empty or at the end.
 */
export function parseCsv(csv, { isStrict = false } = {}) {
  const { text, separator } = readStart(csv);
  const lines = readLines(text, separator, isStrict);
  const isFilled = ({ values, isQuoted }) => values.some(Boolean) || (isStrict && isQuoted);
  const first = lines.findIndex(isFilled);
  if (first < 0) return { columns: [], rows: [] };
  const names = lines[first].values;
  const last = lines.findLastIndex(isFilled);
  const isRow = (line) => isFilled(line) || (isStrict && line.values.length > 1);
  const rows = lines.slice(first + 1, last + 1).filter(isRow);
  for (const [i, { values }] of rows.entries()) {
    if (!isStrict || !values.slice(names.length).some(Boolean)) continue;
    const reason = `it has ${values.length} values for ${names.length} columns. Put a value with a separator in quotes`;
    throw new CsvError(`row ${i + 1}: ${reason}`);
  }
  return {
    columns: names.map((name, i) => name || `Column ${i + 1}`),
    rows: rows.map(({ values }) => names.map((_, i) => values[i] ?? '')),
  };
}

const plain = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * The columns that have the same name as a variable, or nearly: { variable: index }.
 * variables: [{ name, prompt }], where the prompt of a stored format counts more than its number.
 */
export function matchColumns(variables, columns) {
  const find = (name) => {
    const exact = columns.indexOf(name);
    return exact >= 0 ? exact : columns.findIndex((column) => plain(column) && plain(column) === plain(name));
  };
  const found = {};
  for (const { name, prompt } of variables) {
    const index = [prompt, name].map((text) => (text ? find(text) : -1)).find((column) => column >= 0);
    if (index !== undefined) found[name] = index;
  }
  return found;
}
