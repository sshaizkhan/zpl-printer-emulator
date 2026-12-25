// Collects the licences of the Rust libraries that are compiled into the label renderer
// into licenses/labelize/RUST_LIBRARIES.txt. Needs Cargo.
// Usage: node scripts/renderer-licenses.js <source folder of the Labelize release>
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const source = path.resolve(process.argv[2]);
const OUTPUT = path.join(__dirname, '..', 'licenses', 'labelize', 'RUST_LIBRARIES.txt');
const MIT = fs.readFileSync(path.join(__dirname, '..', 'licenses', 'labelize', 'LICENSE'), 'utf8');
const OTHER_CHOICES = /apache|zlib|unlicense|0bsd|bsl|boost|cc0/i;

// Packages without a licence text, and the one from the same repository that has it
const SAME_LICENSE = { 'alloc-stdlib': 'alloc-no-stdlib' };

const mitText = (holder) => MIT.replace(/^Copyright.*$/m, `Copyright (c) ${holder}`);

const metadata = JSON.parse(
  execFileSync(
    'cargo',
    ['metadata', '--locked', '--format-version', '1', '--filter-platform', 'wasm32-unknown-unknown'],
    { cwd: path.join(source, 'wasm'), encoding: 'utf8', maxBuffer: 1e8 }
  )
);
const packages = new Map(metadata.packages.map((info) => [info.id, info]));
const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));

// The libraries that end up in the renderer, so none that only run while it is compiled
const linked = new Set();
(function visit(id) {
  if (linked.has(id) || packages.get(id).targets.some(({ kind }) => kind.includes('proc-macro'))) return;
  linked.add(id);
  for (const { pkg, dep_kinds: kinds } of nodes.get(id).deps) if (kinds.some(({ kind }) => kind === null)) visit(pkg);
})(metadata.resolve.root);

function licenseText({ name, license, authors, manifest_path: manifest }) {
  if (SAME_LICENSE[name]) return licenseText(metadata.packages.find((info) => info.name === SAME_LICENSE[name]));
  const folder = path.dirname(manifest);
  let files = fs.readdirSync(folder).filter((file) => /^(licen[sc]e|copying|notice|unlicense|copyright)/i.test(file));
  files = files.filter((file) => fs.statSync(path.join(folder, file)).isFile()).sort();
  // Where MIT can be chosen, its text is enough
  if (/\bMIT\b/.test(license) && files.some((file) => !OTHER_CHOICES.test(file))) {
    files = files.filter((file) => !OTHER_CHOICES.test(file));
  }
  if (files.length) return files.map((file) => fs.readFileSync(path.join(folder, file), 'utf8')).join('\n');
  if (!/\bMIT\b/.test(license)) throw new Error(`${name} (${license}) contains no licence text`);
  return mitText(authors.map((author) => author.replace(/ *<.*/, '')).join(', ') || `the authors of ${name}`);
}

const byText = new Map([
  [mitText('The Rust Project Contributors').trim(), ['Rust standard library (MIT OR Apache-2.0)']],
]);
for (const info of [...linked].map((id) => packages.get(id))) {
  if (info.source === null) continue; // Labelize itself
  const text = licenseText(info).replace(/\r\n/g, '\n').trim();
  byText.set(text, [...(byText.get(text) || []), `${info.name} ${info.version} (${info.license})`]);
}
const { version } = metadata.packages.find(({ name }) => name === 'labelize');
const sections = [...byText].map(([text, names]) => `${names.sort().join('\n')}\n\n${text}\n`).sort();
fs.writeFileSync(
  OUTPUT,
  [`Labelize ${version} is built with the Rust libraries below, each under its own licence.\n`, ...sections].join(
    `\n${'='.repeat(80)}\n\n`
  )
);
