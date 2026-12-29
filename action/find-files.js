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
  const parts = pattern.match(/\*\*\/|\*\*|\*|\?|[^*?]+/g) ?? [];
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

// What a link leads to, or null if that is nowhere
function followLink(file) {
  try {
    return { stats: fs.statSync(file), real: fs.realpathSync(file) };
  } catch {
    return null;
  }
}

/**
 * The files of the folders that a pattern can match, with links like what they lead to. Other folders are not read,
 * because somebody else can own them. Below the first **, any folder can match.
 */
function* walk(folder, pattern) {
  const parts = pattern.split('/');
  const anywhere = parts.findIndex((part) => part.includes('**'));
  const expressions = parts.slice(0, anywhere).map(toRegExp); // without the last part, the file, if there is no **

  // names: of the folder and those above it. above: where these really are
  function* read(names, above) {
    for (const entry of fs.readdirSync(path.join(folder, ...names), { withFileTypes: true })) {
      const own = [...names, entry.name];
      const link = entry.isSymbolicLink() ? followLink(path.join(folder, ...own)) : null;
      const target = link?.stats ?? entry;
      if (target.isFile()) yield own.join('/');
      if (!target.isDirectory() || IGNORED.has(entry.name)) continue;
      const real = link?.real ?? path.join(above.at(-1), entry.name);
      const expression = expressions[names.length];
      const canMatch = expression ? expression.test(entry.name) : anywhere >= 0 && !above.includes(real); // no circle
      if (canMatch) yield* read(own, [...above, real]);
    }
  }
  yield* read([], [fs.realpathSync(folder)]);
}

/** The files below a folder that match a pattern, with / in their paths. Throws if a pattern matches none. */
function findFiles(folder, patterns) {
  const found = new Set();
  for (const pattern of patterns) {
    const matching = expandBraces(pattern).flatMap((alternative) => {
      const plain = alternative.replace(/^\.\//, '');
      const expression = toRegExp(plain);
      return [...walk(folder, plain)].filter((file) => expression.test(file));
    });
    if (!matching.length) throw new Error(`No file matches ${pattern}`);
    for (const file of matching) found.add(file);
  }
  return [...found].sort();
}

module.exports = { findFiles };
