const fs = require('fs');
const path = require('path');

const IGNORED = new Set(['.git', 'node_modules']);

/** "labels/**\/*.zpl" as a regular expression. It knows **, *, ? and {a,b}. */
function toRegExp(pattern) {
  const parts = pattern.replace(/^\.\//, '').match(/\*\*\/|\*\*|\*|\?|\{[^}]*\}|[^*?{]+|\{/g) ?? [];
  const escape = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const expression = parts.map((part) => {
    if (part === '**/') return '(?:[^/]+/)*';
    if (part === '**') return '.*';
    if (part === '*') return '[^/]*';
    if (part === '?') return '[^/]';
    if (/^\{.*\}$/.test(part)) return `(?:${part.slice(1, -1).split(',').map(escape).join('|')})`;
    return escape(part);
  });
  return new RegExp(`^${expression.join('')}$`);
}

function* walk(folder, prefix = '') {
  for (const entry of fs.readdirSync(path.join(folder, prefix), { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) {
      if (!IGNORED.has(entry.name)) yield* walk(folder, `${name}/`);
    } else if (entry.isFile()) yield name;
  }
}

/** The files below a folder that match a pattern, with / in their paths. Throws if a pattern matches none. */
function findFiles(folder, patterns) {
  const all = [...walk(folder)];
  const found = new Set();
  for (const pattern of patterns) {
    const matching = all.filter((file) => toRegExp(pattern).test(file));
    if (!matching.length) throw new Error(`No file matches ${pattern}`);
    for (const file of matching) found.add(file);
  }
  return [...found].sort();
}

module.exports = { findFiles };
