/** Reads tables for the variables of a design. */

// The separator that splits the first row into the most columns, outside of quotes
function separatorOf(text) {
  const [first] = text.replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/, 1);
  const count = (separator) => first.split(separator).length;
  return [',', ';', '\t', '|'].reduce((best, separator) => (count(separator) > count(best) ? separator : best));
}

/**
 * Read CSV with the names of its columns in the first row, after a line such as sep=; for Excel, if there is one.
 * Returns { columns, rows }, all of them texts.
 */
export function parseCsv(csv) {
  const [start, told] = /^\uFEFF?(?:"?sep=([^\w\r\n])"?[^\S\t\n]*(?:\n|$))?/i.exec(csv);
  const text = csv.slice(start.length);
  const separator = told ?? separatorOf(text);
  const lines = [[]];
  let value = '';
  let isQuoted = false;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (isQuoted) {
      if (character !== '"') value += character;
      else if (text[i + 1] === '"') value += text[++i];
      else isQuoted = false;
    } else if (character === '"' && !value.trim()) {
      value = '';
      isQuoted = true;
    } else if (character === separator) {
      lines.at(-1).push(value.trim());
      value = '';
    } else if (character === '\n') {
      lines.at(-1).push(value.trim());
      value = '';
      lines.push([]);
    } else value += character;
  }
  lines.at(-1).push(value.trim());

  const [names, ...rows] = lines.filter((line) => line.some(Boolean));
  if (!names) return { columns: [], rows: [] };
  return {
    columns: names.map((name, i) => name || `Column ${i + 1}`),
    rows: rows.map((row) => names.map((_, i) => row[i] ?? '')),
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
