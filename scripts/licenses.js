// Collects the licences of the npm packages that are distributed with the web app, the
// Docker images, the desktop app and the MCP server into licenses/THIRD_PARTY.txt.
// Install the packages of every folder in FOLDERS first.
// Usage: node scripts/licenses.js [--check]
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUTPUT = path.join(ROOT, 'licenses', 'THIRD_PARTY.txt');
const RUST_LIBRARIES = path.join(ROOT, 'licenses', 'labelize', 'RUST_LIBRARIES.txt');
const FOLDERS = ['.', 'core', 'web/server', 'web/client', 'mcp-server'];
// Development dependencies that are distributed: the CSS of the web app has one, and the bundle of the MCP server the others
const EXTRA = { 'web/client': ['tailwindcss'], 'mcp-server': ['@modelcontextprotocol/server', 'zod'] };
const RENDERER = '@goodboy008/labelize-wasm'; // its licences are in licenses/labelize
// Ask whether another licence allows what the project does with the package before adding it
const ALLOWED = ['0BSD', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'MIT', 'OFL-1.1'];

const isAllowed = (license) =>
  license
    .split(' OR ')
    .some((option) => option.split(' AND ').every((id) => ALLOWED.includes(id.replace(/[()]/g, ''))));

const readPackage = (folder) => JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));

function findPackage(name, from) {
  for (let folder = from; folder.startsWith(ROOT); folder = path.dirname(folder)) {
    const candidate = path.join(folder, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
  }
  throw new Error(
    `${name} is not installed. Install the packages of ${path.relative(ROOT, from) || 'the main folder'}`
  );
}

// Adds the folders of the packages that a package needs at run time
function collect(names, from, found) {
  for (const name of names) {
    const folder = findPackage(name, from);
    if (found.has(folder)) continue;
    found.add(folder);
    collect(Object.keys(readPackage(folder).dependencies || {}), folder, found);
  }
  return found;
}

function licenseText(folder, { name, license, author }) {
  const files = fs.readdirSync(folder);
  const texts = files.filter((file) => /^(licen[sc]e|copying|notice)/i.test(file)).sort();
  if (texts.length) return texts.map((file) => fs.readFileSync(path.join(folder, file), 'utf8')).join('\n');

  const readme = files.find((file) => /^readme/i.test(file));
  const [section] = (readme && /^#+ *licen[sc]e[^]*/im.exec(fs.readFileSync(path.join(folder, readme), 'utf8'))) || [];
  if (section?.includes('Permission is hereby granted')) return section;
  if (license !== 'MIT') throw new Error(`${name} contains no licence text`);
  const holder = (author?.name || author || `the authors of ${name}`).replace(/ *<.*/, '');
  const mit = fs.readFileSync(path.join(ROOT, 'licenses', 'labelize', 'LICENSE'), 'utf8');
  return mit.replace(/^Copyright.*$/m, `Copyright (c) ${holder}`);
}

function createList() {
  const byText = new Map();
  for (const folder of FOLDERS.map((name) => path.join(ROOT, name))) {
    const names = Object.keys(readPackage(folder).dependencies || {});
    for (const found of collect([...names, ...(EXTRA[path.relative(ROOT, folder)] || [])], folder, new Set())) {
      const info = readPackage(found);
      if (info.name === RENDERER) continue;
      if (!isAllowed(String(info.license))) {
        throw new Error(`${info.name} has the licence ${info.license}, which is not in the list of allowed ones`);
      }
      const text = licenseText(found, info).replace(/\r\n/g, '\n').trim();
      if (!byText.has(text)) byText.set(text, new Set());
      byText.get(text).add(`${info.name} ${info.version} (${info.license})`);
    }
  }
  const sections = [...byText].map(([text, packages]) => `${[...packages].sort().join('\n')}\n\n${text}\n`).sort();
  return [
    'ZPL Printer Emulator is distributed with the packages below, each under its own licence.\n' +
      'The licences of the label renderer are in the folder labelize.\n',
    ...sections,
  ].join(`\n${'='.repeat(80)}\n\n`);
}

const renderer = readPackage(findPackage(RENDERER, ROOT)).version;
if (!fs.readFileSync(RUST_LIBRARIES, 'utf8').startsWith(`Labelize ${renderer} `)) {
  throw new Error(`Update licenses/labelize for Labelize ${renderer}, see CONTRIBUTING.md`);
}
const list = createList();
if (!process.argv.includes('--check')) fs.writeFileSync(OUTPUT, list);
else if (fs.readFileSync(OUTPUT, 'utf8') !== list) {
  throw new Error('licenses/THIRD_PARTY.txt is out of date. Run: yarn run licenses');
}
