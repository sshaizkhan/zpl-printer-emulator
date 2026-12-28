/**
 * Prints the fixtures of manifest.json, and compares what comes out with what they expect.
 *
 *   node fixtures/run.mjs                     run all cases
 *   node fixtures/run.mjs gs1-pallet ...      only those with these IDs
 *   node fixtures/run.mjs --list              show the cases
 *   node fixtures/run.mjs --json report.json  also write the results to a file
 *
 * UPDATE_LABELS=1 replaces the reference images that differ. It needs the packages of core/ (npm ci --prefix core).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const require = createRequire(new URL('../core/index.js', import.meta.url));
const { VirtualPrinter, defaults, fields } = require('./index.js');
const { loadZxing } = require('./zxing.js');
const { PNG } = require('pngjs');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const UNSUPPORTED = 'unsupported'; // in place of what the reader reads, for a barcode that it does not know

const { version } = require('./package.json');
export const manifest = JSON.parse(readFileSync(new URL('manifest.json', import.meta.url), 'utf8'));

// ^ and ~ start a command, and _ starts a character code after ^FH
const escape = (text) => text.replace(/[\^~_]/g, (character) => `_${character.charCodeAt(0).toString(16)}`);

function fill(text, values, change = (value) => value) {
  return text.replace(/\{\{([\w.]+)\}\}/g, (_, name) => {
    if (!Object.hasOwn(values, name)) throw new Error(`There is no value for {{${name}}}`);
    return change(values[name]);
  });
}

/** What the reader finds in an image, such as ["Code128 PACK-42"], in the order of the alphabet */
async function decode({ width, height, data }) {
  const readBarcodes = await loadZxing();
  const image = { width, height, data: new Uint8ClampedArray(data) };
  const found = await readBarcodes(image, { tryInvert: false, maxNumberOfSymbols: 255 });
  return found.map(({ format, text }) => `${format} ${text}`).sort();
}

/** Returns what is wrong with the image, or null. Writes it beside the reference if it looks different. */
function compareImage(image, file, update) {
  const reference = path.join(ROOT, file);
  const actual = file.replace(/\.png$/, '.actual.png');
  let problem = `There is no reference image ${file}`;
  if (existsSync(reference)) {
    const [now, before] = [image, readFileSync(reference)].map((data) => PNG.sync.read(data));
    if (now.width !== before.width || now.height !== before.height) {
      problem = `The label has ${now.width}x${now.height} dots, and ${file} has ${before.width}x${before.height}`;
    } else {
      let dots = 0;
      for (let i = 0; i < now.data.length; i += 4) if (now.data[i] !== before.data[i]) dots++;
      if (!dots) return null;
      problem = `${dots} dots differ from ${file}`;
    }
  }
  writeFileSync(update ? reference : path.join(ROOT, actual), image);
  return update ? null : `${problem}. The label is in ${actual}`;
}

/** Prints a case with a new printer. Resolves to { labels, problems, errors, held, reply } */
async function print({ zpl, setup = [], printer: settings, query }, values) {
  const printer = new VirtualPrinter({ ...defaults, ...settings });
  const labels = [];
  const errors = [];
  printer.on('label', (label) => labels.push(label));
  printer.on('render-error', (err) => errors.push(err.message));
  const read = (file) => fill(readFileSync(path.join(ROOT, file), 'utf8'), values, escape);
  try {
    for (const file of setup) await printer.receive(read(file));
    const job = read(zpl);
    const problems = (await printer.check(job)).map(({ severity, command, message }) =>
      [severity, command, message].filter(Boolean).join(' ')
    );
    await printer.receive(job);
    const { waiting, heldBy } = printer.status;
    let reply = null;
    if (query) await printer.receive(query, (data) => (reply = data.toString('utf8')));
    // Clear the faults, so that the labels that they hold are printed
    for (const fault of heldBy) printer.configs[fault] = false;
    printer.update();
    await printer.printing;
    return { labels, problems, errors, held: waiting ? { waiting, heldBy } : null, reply };
  } finally {
    printer.remove();
  }
}

/** Resolves to { id, result, checks: [{ name, result, expected, actual }], labels: [{ barcodes, decoded }] } */
export async function runCase(fixture, { update = false } = {}) {
  const { id, values = {}, expected } = fixture;
  const checks = [];
  const check = (name, actual, wanted) => {
    if (isDeepStrictEqual(actual, wanted)) checks.push({ name, result: 'passed' });
    else checks.push({ name, result: 'failed', expected: wanted, actual });
  };
  const labels = [];
  try {
    const wanted = JSON.parse(JSON.stringify(expected), (_, value) =>
      typeof value === 'string' ? fill(value, values) : value
    );
    const { labels: images, ...printer } = await print(fixture, values);
    check('problems', printer.problems, wanted.problems ?? []);
    check('errors', printer.errors, wanted.errors ?? []);
    check('held', printer.held, wanted.held ?? null);
    if (fixture.query) check('reply', printer.reply, wanted.reply);
    check('number of labels', images.length, wanted.labels.length);

    for (const [i, { zpl, image }] of images.entries()) {
      const { texts, barcodes = [], reference } = wanted.labels[i] ?? {};
      const checkLabel = (what, ...values) => check(`${what} of label ${i + 1}`, ...values);
      const printed = fields(zpl);
      const sent = printed.filter(({ type }) => type !== 'text').map(({ type, data }) => ({ type, data }));
      const decoded = await decode(PNG.sync.read(Buffer.from(image)));
      labels.push({ barcodes: sent, decoded });

      const missing = texts?.filter((text) => !printed.some(({ type, data }) => type === 'text' && data === text));
      if (texts) checkLabel('missing texts', missing, []);
      const intended = barcodes.map(({ type, data }) => ({ type, data }));
      checkLabel('barcode data', sent, intended);
      const readable = barcodes
        .map((barcode) => barcode.decoded)
        .filter((text) => text !== null && text !== UNSUPPORTED);
      checkLabel('decoded barcodes', decoded, readable.sort());
      for (const { type } of barcodes.filter((barcode) => barcode.decoded === UNSUPPORTED)) {
        checks.push({ name: `decoded ${type} of label ${i + 1}`, result: UNSUPPORTED });
      }
      if (reference) checkLabel('image', compareImage(Buffer.from(image), reference, update), null);
    }
  } catch (err) {
    checks.push({ name: 'run', result: 'failed', actual: err.message });
  }
  return { id, result: checks.some(({ result }) => result === 'failed') ? 'failed' : 'passed', checks, labels };
}

async function main() {
  const { values: options, positionals: ids } = parseArgs({
    options: { list: { type: 'boolean' }, json: { type: 'string' } },
    allowPositionals: true,
  });
  const unknown = ids.filter((id) => !manifest.cases.some((fixture) => fixture.id === id));
  if (unknown.length) throw new Error(`There is no case ${unknown.join(', ')}. --list shows them`);
  const cases = manifest.cases.filter(({ id }) => !ids.length || ids.includes(id));
  if (options.list) return cases.forEach(({ id, proves }) => console.log(`${id.padEnd(24)}${proves}`));

  const results = [];
  for (const fixture of cases) {
    const result = await runCase(fixture, { update: !!process.env.UPDATE_LABELS });
    results.push(result);
    const unread = result.checks.filter((check) => check.result === UNSUPPORTED).map(({ name }) => name);
    console.log(`${result.result} ${result.id}${unread.length ? ` (${UNSUPPORTED}: ${unread.join(', ')})` : ''}`);
    for (const { name, expected, actual } of result.checks.filter((check) => check.result === 'failed')) {
      console.log(`  ${name}: ${JSON.stringify(actual)}`);
      if (expected != null) console.log(`    expected: ${JSON.stringify(expected)}`);
    }
  }
  const failed = results.filter(({ result }) => result === 'failed').length;
  console.log(`${results.length - failed} of ${results.length} cases passed`);
  if (options.json) {
    const report = {
      emulator: version,
      format: manifest.format,
      passed: results.length - failed,
      failed,
      cases: results,
    };
    writeFileSync(options.json, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
