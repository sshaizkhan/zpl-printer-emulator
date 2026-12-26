// Usage:
//   node scripts/version.mjs --bump   sets the next version, if CHANGELOG.md has unreleased entries, and prints it
//   node scripts/version.mjs --notes  prints the changelog of the current version, for its release
//   node scripts/version.mjs --badge  shows the current version in the README, once it is released
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const CHANGELOG = 'CHANGELOG.md';
const PACKAGES = ['', 'core/', 'web/', 'web/server/', 'web/client/', 'js-client/'];
const PYTHON_PACKAGE = 'python-client/pyproject.toml';
const LOCK_FILES = ['core/', 'web/', 'web/server/', 'web/client/'];
const REPOSITORY = 'https://github.com/sshaizkhan/zpl-printer-emulator';

const read = (file) => readFileSync(new URL(file, ROOT), 'utf8');
const write = (file, text) => writeFileSync(new URL(file, ROOT), text);

/** The text below a heading such as "## Unreleased", without the heading. */
export function findSection(changelog, title) {
  const [, ...sections] = `\n${changelog}`.split(/\n## /);
  const section = sections.find((text) => text.split('\n', 1)[0].trim() === title);
  return section?.split('\n').slice(1).join('\n').trim() ?? '';
}

/** The version after this one, or null if there is nothing to release. */
export function nextVersion(version, changes) {
  if (!/^- /m.test(changes)) return null;
  const [major, minor, patch] = version.split('.').map(Number);
  if (/^### Removed/m.test(changes) || /^- \*\*Breaking:\*\*/m.test(changes)) return `${major + 1}.0.0`;
  if (/^### Added/m.test(changes)) return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** Replace the version of a package.json or pyproject.toml, or both of a package-lock.json. The rest stays as it is. */
export function setVersion(text, from, to, count = 1) {
  let left = count;
  const changed = text.replace(/("version": |^version = )"([^"]+)"/gm, (match, name, version) =>
    version === from && left-- > 0 ? `${name}"${to}"` : match
  );
  if (left > 0) throw new Error(`Version ${from} was not found`);
  return changed;
}

/** Set the version of the badge in the README. Its address changes, so nobody gets an old image from a cache. */
export function setBadge(readme, version) {
  const badge = /(img\.shields\.io\/badge\/release-v)[\d.]+(?=-)/;
  if (!badge.test(readme)) throw new Error('The README has no release badge');
  return readme.replace(badge, `$1${version}`);
}

function bump() {
  const { version } = JSON.parse(read('package.json'));
  const changelog = read(CHANGELOG);
  const next = nextVersion(version, findSection(changelog, 'Unreleased'));
  if (!next) return;
  for (const file of [...PACKAGES.map((folder) => `${folder}package.json`), PYTHON_PACKAGE]) {
    write(file, setVersion(read(file), version, next));
  }
  for (const folder of LOCK_FILES) {
    const file = `${folder}package-lock.json`;
    write(file, setVersion(read(file), version, next, 2));
  }
  write(CHANGELOG, changelog.replace(/^## Unreleased$/m, `## ${next}`));
  console.log(next);
}

function printNotes() {
  const { version } = JSON.parse(read('package.json'));
  const notes = findSection(read(CHANGELOG), version);
  if (!notes) throw new Error(`${CHANGELOG} has no entries for version ${version}`);
  // Links to files of the repository do not work in a release
  console.log(notes.replace(/\]\((?!https?:)/g, `](${REPOSITORY}/blob/v${version}/`));
}

function updateBadge() {
  const { version } = JSON.parse(read('package.json'));
  write('README.md', setBadge(read('README.md'), version));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--bump') bump();
  else if (process.argv[2] === '--notes') printNotes();
  else if (process.argv[2] === '--badge') updateBadge();
  else throw new Error('Use --bump, --notes or --badge');
}
