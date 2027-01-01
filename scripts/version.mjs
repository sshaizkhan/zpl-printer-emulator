// Usage:
//   node scripts/version.mjs --bump   sets the next version, if CHANGELOG.md has unreleased entries, and prints it
//   node scripts/version.mjs --notes  prints the changelog of the current version, for its release
//   node scripts/version.mjs --badges shows the current version in the README, once it is published
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const CHANGELOG = 'CHANGELOG.md';
const PACKAGES = ['', 'core/', 'web/', 'web/server/', 'web/client/', 'js-client/', 'vscode/', 'mcp-server/'];
const OTHER_PACKAGES = ['python-client/pyproject.toml', 'dotnet-client/src/ZplPrinterClient.csproj'];
// The package itself, and where the documentation and the example ask for it
const MAVEN_FILES = ['java-client/pom.xml', 'java-client/README.md', 'examples/java/pom.xml'];
// With the version of the server and of its package
const MCP_MANIFEST = 'mcp-server/server.json';
const LOCK_FILES = ['core/', 'web/', 'web/server/', 'web/client/', 'vscode/', 'mcp-server/'];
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

/** Replace the version of a package.json, pyproject.toml, .csproj or pom.xml, or both of a package-lock.json. The rest stays. */
export function setVersion(text, from, to, count = 1) {
  let left = count;
  const changed = text.replace(/("version": "|^version = "|<[Vv]ersion>)([^"<]+)/gm, (match, name, version) =>
    version === from && left-- > 0 ? `${name}${to}` : match
  );
  if (left > 0) throw new Error(`Version ${from} was not found`);
  return changed;
}

/** Set the version of the badges in the README. Their address changes, so nobody gets an old image from a cache. */
export function setBadges(readme, version) {
  return ['release', 'npm', 'PyPI', 'VS%20Code'].reduce((text, name) => {
    const badge = new RegExp(`(img\\.shields\\.io/badge/${name}-v)[\\d.]+(?=-)`);
    if (!badge.test(text)) throw new Error(`The README has no ${name} badge`);
    return text.replace(badge, `$1${version}`);
  }, readme);
}

function bump() {
  const { version } = JSON.parse(read('package.json'));
  const changelog = read(CHANGELOG);
  const next = nextVersion(version, findSection(changelog, 'Unreleased'));
  if (!next) return;
  const others = [...OTHER_PACKAGES, ...MAVEN_FILES];
  for (const file of [...PACKAGES.map((folder) => `${folder}package.json`), ...others]) {
    write(file, setVersion(read(file), version, next));
  }
  for (const folder of LOCK_FILES) {
    const file = `${folder}package-lock.json`;
    write(file, setVersion(read(file), version, next, 2));
  }
  write(MCP_MANIFEST, setVersion(read(MCP_MANIFEST), version, next, 2));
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

function updateBadges() {
  const { version } = JSON.parse(read('package.json'));
  write('README.md', setBadges(read('README.md'), version));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--bump') bump();
  else if (process.argv[2] === '--notes') printNotes();
  else if (process.argv[2] === '--badges') updateBadges();
  else throw new Error('Use --bump, --notes or --badges');
}
