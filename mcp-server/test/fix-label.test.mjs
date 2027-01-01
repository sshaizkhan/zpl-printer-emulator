/** The tool that agents use for most labels: what it reads and saves, and what it costs. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ask, withServer } from './client.mjs';

const BUILT = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const read = (name) => readFileSync(new URL(`../../examples/mcp/labels/${name}.zpl`, import.meta.url), 'utf8');
const BROKEN = read('before');
const RIGHT = read('after');
const MAX_DEFINITION = 900; // characters. An agent gets it in every request

const parent = mkdtempSync(path.join(tmpdir(), 'fix-label-'));
const folder = path.join(parent, 'project');
mkdirSync(folder);
after(() => rmSync(parent, { recursive: true, maxRetries: 5 }));

const write = (name, text) => writeFileSync(path.join(folder, name), text);
const load = (name) => readFileSync(path.join(folder, name), 'utf8');

const toolTest = (title, use, { env, cwd = folder } = {}) =>
  test(title, { timeout: 60000 }, async () => {
    const start = { args: [BUILT], cwd, env: { ZPL_MCP_ALL_TOOLS: '', ...env } };
    const errors = await withServer(start, (client) => use((args) => ask(client, 'fix_label', args), client));
    assert.equal(errors, '');
  });

toolTest('it is the only tool unless others are turned on, and is small', async (fix, client) => {
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map(({ name }) => name),
    ['fix_label']
  );
  const [{ name, description, inputSchema, annotations }] = tools;
  assert.equal(annotations.readOnlyHint, false);
  const { length } = JSON.stringify({ name, description, input_schema: inputSchema });
  assert.ok(length <= MAX_DEFINITION, `It has ${length} characters`);
});

toolTest('a file is corrected and saved, and a right one is not touched', async (fix) => {
  write('broken.zpl', BROKEN.replaceAll('\n', '\r\n'));
  const { result, text } = await fix({ file: 'broken.zpl' });
  assert.deepEqual([result.verdict, result.saved, result.left, result.zpl], ['clean', true, [], undefined]);
  const [{ id, line, before, after: now }] = result.changes;
  assert.deepEqual([id, line, before], ['cut_off', 6, '^FO560,280']);
  assert.equal(load('broken.zpl'), BROKEN.replace(before, now).replaceAll('\n', '\r\n'));
  assert.match(text, /corrected and saved/);

  write('right.zpl', RIGHT);
  const right = await fix({ file: path.join(folder, 'right.zpl') });
  assert.deepEqual([right.result.verdict, right.result.saved, right.result.changes], ['clean', false, []]);
  assert.equal(load('right.zpl'), RIGHT);
  assert.deepEqual(readdirSync(folder).sort(), ['broken.zpl', 'right.zpl']); // no copy is left
});

toolTest('without a file, or with save: false, the new ZPL comes back', async (fix) => {
  write('kept.zpl', BROKEN);
  for (const args of [{ zpl: BROKEN }, { file: 'kept.zpl', save: false }]) {
    const { result, png } = await fix({ ...args, image: true });
    assert.deepEqual([result.verdict, result.saved], ['clean', false]);
    assert.ok(result.zpl.includes(result.changes[0].after));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [812, 1218]);
  }
  assert.equal(load('kept.zpl'), BROKEN);
});

toolTest('what it cannot correct is told, and the size of the paper counts', async (fix) => {
  const { result } = await fix({ zpl: '^XA^FO40,40^BEN,80^FD1234567890129^FS^XZ' });
  assert.deepEqual([result.verdict, result.changes, result.leftCount > 0], ['warnings', [], true]);
  const { result: small } = await fix({ zpl: RIGHT, paper: '2 x 1in, 203 dpi' });
  assert.notEqual(small.verdict, 'clean');
  await assert.rejects(fix({ zpl: RIGHT, paper: 'A4' }), /paper: must be like/);
  await assert.rejects(fix({ zpl: RIGHT, file: 'kept.zpl' }), /either file or zpl/);
  await assert.rejects(fix({}), /either file or zpl/);
});

toolTest('only label files of the folder can be reached', async (fix) => {
  writeFileSync(path.join(parent, 'outside.zpl'), BROKEN);
  write('notes.json', '{}');
  write('latin.zpl', Buffer.from('^XA^FDCaf\xe9^FS^XZ', 'latin1'));
  await assert.rejects(fix({ file: '../outside.zpl' }), /must be in the folder/);
  await assert.rejects(fix({ file: path.join(parent, 'outside.zpl') }), /must be in the folder/);
  await assert.rejects(fix({ file: 'notes.json' }), /must be a label/);
  await assert.rejects(fix({ file: '.' }), /must be in the folder/);
  await assert.rejects(fix({ file: 'missing.zpl' }), /no such file/);
  await assert.rejects(fix({ file: 'latin.zpl' }), /not UTF-8/);
  if (process.platform !== 'win32') {
    symlinkSync(path.join(parent, 'outside.zpl'), path.join(folder, 'link.zpl'));
    await assert.rejects(fix({ file: 'link.zpl' }), /must be in the folder/);
  }
  assert.equal(readFileSync(path.join(parent, 'outside.zpl'), 'utf8'), BROKEN);
});

toolTest(
  'a server without a folder of its own reads no file',
  (fix) => assert.rejects(fix({ file: 'label.zpl' }), /Send zpl instead/),
  { cwd: path.parse(tmpdir()).root }
);

toolTest(
  'a file can be as large as the text of a call',
  async (fix) => {
    write('large.zpl', `^XA^FX${'x'.repeat(2000)}^XZ`);
    await assert.rejects(fix({ file: 'large.zpl' }), /at most 1000 are allowed/);
  },
  { env: { ZPL_MCP_MAX_INPUT_BYTES: '1000' } }
);
