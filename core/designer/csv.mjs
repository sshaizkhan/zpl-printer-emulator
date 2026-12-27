/** Reads tables for the variables of a design. */

// The separator that splits the first row into the most columns, outside of quotes
function separatorOf(text) {
  const [first] = text.replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/, 1);
  const count = (separator) => first.split(separator).length;
  return [',', ';', '\t', '|'].reduce((best, separator) => (count(separator) > count(best) ? separator : best));
}

/** Read CSV with the names of its columns in the first row. Returns { columns, rows }, all of them texts. */
export function parseCsv(csv) {
  const text = csv.replace(/^\uFEFF/, '');
  const separator = separatorOf(text);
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

/** The columns for variables that have the same name, or nearly: { variable: index }. */
export function matchColumns(variables, columns) {
  const found = {};
  for (const variable of variables) {
    const exact = columns.indexOf(variable);
    const index =
      exact >= 0 ? exact : columns.findIndex((column) => plain(column) && plain(column) === plain(variable));
    if (index >= 0) found[variable] = index;
  }
  return found;
}
