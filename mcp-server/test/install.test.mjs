/**
 * Installs the packed server outside of the repository, and lets a client correct a broken label with it. MCP_TARBALL is
 * the package to test. Without it, one is packed from dist/.
 */
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ask, withServer } from './client.mjs';

const { cases } = JSON.parse(readFileSync(new URL('../../fixtures/tools.json', import.meta.url), 'utf8'));
const { zpl: BROKEN } = cases.find(({ id }) => id === 'shipping-broken');
const EXPECTED = { type: 'code128', data: '0012345678' };

let folder;
let installed;
let command;

before(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'zpl-mcp-install-'));
  const packed = path.join(folder, 'packed');
  const given = process.env.MCP_TARBALL;
  const project = path.join(folder, 'project with a space');
  mkdirSync(packed);
  mkdirSync(project);
  const run = (line, cwd) => execSync(line, { cwd, stdio: 'pipe' });
  // Without scripts, because they would build dist/ again while the other tests start servers from it
  if (!given)
    run(`npm pack --ignore-scripts --pack-destination "${packed}"`, fileURLToPath(new URL('..', import.meta.url)));
  const tarball = given ? path.resolve(given) : path.join(packed, readdirSync(packed)[0]);
  writeFileSync(path.join(project, 'package.json'), '{ "private": true }');
  // The bundle has everything, so this needs no registry
  run(`npm install --offline --no-audit --no-fund "${tarball}"`, project);
  installed = path.join(project, 'node_modules', 'zpl-printer-mcp');
  command = path.join(project, 'node_modules', '.bin', `zpl-printer-mcp${process.platform === 'win32' ? '.cmd' : ''}`);
  cpSync(fileURLToPath(new URL('no-network.cjs', import.meta.url)), path.join(folder, 'no-network.cjs'));
});
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

test('the package has all that it needs, and no source code', () => {
  for (const file of [
    'README.md',
    'dist/index.js',
    'dist/worker.js',
    'dist/labelize.wasm',
    'dist/zxing.wasm',
    'dist/LICENSE',
    'dist/licenses/THIRD_PARTY.txt',
    'dist/licenses/labelize/LICENSE',
  ]) {
    assert.ok(existsSync(path.join(installed, file)), file);
  }
  assert.deepEqual(readdirSync(installed).sort(), ['README.md', 'dist', 'package.json']);
  // Nothing else was installed
  const packages = readdirSync(path.dirname(installed)).filter((name) => !name.startsWith('.'));
  assert.deepEqual(packages, ['zpl-printer-mcp']);
});

test('the demo of the guide works with the installed package', () => {
  const demo = fileURLToPath(new URL('../../examples/mcp/demo.mjs', import.meta.url));
  const server = path.join(installed, 'dist', 'index.js');
  const output = execFileSync(process.execPath, [demo, process.execPath, server], { cwd: folder, encoding: 'utf8' });
  assert.match(
    output,
    /before\.zpl\n {2}validate_label: warnings\n {4}line 6: It does not fit on the label.*\(cut_off\)/
  );
  assert.match(output, /scan_barcodes: failed, 0012345678 is unreadable/);
  assert.match(output, /after\.zpl\n {2}validate_label: clean\n {2}scan_barcodes: matched/);
  assert.match(output, /The demo works/);
});

test('a client finds the mistake, corrects it, and proves it with the barcode', { timeout: 60000 }, async () => {
  const env = { NODE_OPTIONS: `--require "${path.join(folder, 'no-network.cjs').replaceAll('\\', '/')}"` };
  const errors = await withServer({ command, env }, async (client) => {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map(({ name }) => name),
      [
        'fix_label',
        'write_labels',
        'validate_label',
        'render_label',
        'scan_barcodes',
        'inspect_label',
        'get_command_reference',
        'compare_labels',
      ]
    );
    const { result: help } = await ask(client, 'get_command_reference', { names: ['^FO'] });
    assert.match(help.commands[0].example, /\^FO/);
    const { contents } = await client.readResource({ uri: 'zpl://examples/shipping-broken' });
    assert.equal(contents[0].text, BROKEN);
    const scan = (zpl, data) => ask(client, 'scan_barcodes', { zpl, expected: [{ ...EXPECTED, data }] });

    // Broken, for the reason that is meant
    const { result: broken } = await ask(client, 'validate_label', { zpl: BROKEN });
    assert.equal(broken.verdict, 'warnings');
    assert.deepEqual(
      broken.findings.map(({ id, command: about }) => [id, about]),
      [['cut_off', '^BC']]
    );
    const before = await ask(client, 'render_label', { zpl: BROKEN });
    assert.equal(before.result.status, 'rendered');
    const unread = await scan(BROKEN, EXPECTED.data);
    assert.deepEqual([unread.result.verdict, unread.result.expected[0].result], ['failed', 'unreadable']);

    // The client only changes the part that the finding is about
    const [{ start, end }] = broken.findings;
    const field = BROKEN.slice(start, end);
    const moved = field.replace(/^\^FO\d+,/, '^FO120,');
    assert.notEqual(moved, field);
    const fixed = BROKEN.slice(0, start) + moved + BROKEN.slice(end);

    const { result: checked } = await ask(client, 'validate_label', { zpl: fixed });
    assert.deepEqual([checked.verdict, checked.findings, checked.skippedCount], ['clean', [], 0]);
    const corrected = await ask(client, 'render_label', { zpl: fixed });
    assert.ok(!corrected.png.equals(before.png));
    assert.equal((await scan(fixed, EXPECTED.data)).result.verdict, 'matched');
    assert.equal((await scan(fixed, '0012345679')).result.verdict, 'failed');
  });
  assert.equal(errors, ''); // no label, and no use of the network
});
