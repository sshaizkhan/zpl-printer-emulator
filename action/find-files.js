const fs = require('fs');
const path = require('path');

const IGNORED = new Set(['.git', 'node_modules']);

/** "{a,b*}/c" as ["a/c", "b*\/c"], since each alternative is a pattern. The innermost braces come first. */
function expandBraces(pattern) {
  const braces = pattern.match(/\{([^{}]*)\}/);
  if (!braces) return [pattern];
  const [before, after] = [pattern.slice(0, braces.index), pattern.slice(braces.index + braces[0].length)];
  return braces[1].split(',').flatMap((alternative) => expandBraces(before + alternative + after));
}

/** "labels/**\/*.zpl" as a regular expression. It knows **, * and ?. */
function toRegExp(pattern) {
  const parts = pattern.replace(/^\.\//, '').match(/\*\*\/|\*\*|\*|\?|[^*?]+/g) ?? [];
  const escape = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const expression = parts.map((part) => {
    if (part === '**/') return '(?:[^/]+/)*';
    if (part === '**') return '.*';
    if (part === '*') return '[^/]*';
    if (part === '?') return '[^/]';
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
    const expressions = expandBraces(pattern).map(toRegExp);
    const matching = all.filter((file) => expressions.some((expression) => expression.test(file)));
    if (!matching.length) throw new Error(`No file matches ${pattern}`);
    for (const file of matching) found.add(file);
  }
  return [...found].sort();
}

module.exports = { findFiles };
