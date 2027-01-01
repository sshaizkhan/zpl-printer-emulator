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

toolTest('only it and write_labels are there unless others are turned on, and it is small', async (fix, client) => {
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map(({ name }) => name),
    ['fix_label', 'write_labels']
  );
  const [{ name, description, inputSchema, annotations }] = tools;
  assert.equal(annotations.readOnlyHint, false);
  const { length } = JSON.stringify({ name, description, input_schema: inputSchema });
  assert.ok(length <= MAX_DEFINITION, `It has ${length} characters`);
});

toolTest('a file is corrected and saved, and a right one is not touched', async (fix) => {
  write('broken.zpl', BROKEN.replaceAll('\n', '\r\n'));
  const { result, text } = await fix({ file: 'broken.zpl' });
  assert.deepEqual([result.verdict, result.saved, result.left], ['clean', true, []]);
  assert.equal(result.zpl, load('broken.zpl')); // so that the agent sees the label without reading the file
  const [{ id, line, before, after: now }] = result.changes;
  assert.deepEqual([id, line, before], ['cut_off', 6, '^FO560,280']);
  assert.equal(load('broken.zpl'), BROKEN.replace(before, now).replaceAll('\n', '\r\n'));
  assert.match(text, /corrected and saved/);

  write('right.zpl', RIGHT);
  const right = await fix({ file: path.join(folder, 'right.zpl') });
  assert.deepEqual([right.result.verdict, right.result.saved, right.result.changes], ['clean', false, []]);
  assert.equal(right.result.zpl, RIGHT);
  assert.equal(load('right.zpl'), RIGHT);
  assert.deepEqual(readdirSync(folder).sort(), ['broken.zpl', 'right.zpl']); // no copy is left
});

toolTest('the agent corrects the rest with edits, which are checked and saved', async (fix) => {
  const TWO = '^XA\r\n^FO40,40^A0N,40^FDWrong name^FS\r\n^F040,120^A0N,40^FDText^FS\r\n^XZ\r\n';
  write('edited.zpl', TWO);
  const edits = [{ old: 'Wrong name^FS\n', new: 'Name of $& ^FS\n' }];
  const { result } = await fix({ file: 'edited.zpl', edits });
  assert.deepEqual([result.verdict, result.saved, result.changes.length, result.zpl], ['clean', true, 1, undefined]);
  const now = TWO.replace('Wrong name', () => 'Name of $& ').replace('^F040', '^FO40');
  assert.equal(load('edited.zpl'), now);

  for (const old of ['no such text', '^FS']) {
    await assert.rejects(fix({ file: 'edited.zpl', edits: [{ old, new: '' }] }), /edits\.0\.old: it must be .* once/);
  }
  assert.equal(load('edited.zpl'), now);
  const { result: sent } = await fix({ zpl: TWO, edits });
  assert.equal(sent.zpl, now);
});

toolTest('a new label is written, corrected and saved in one call', async (fix) => {
  const { result, text } = await fix({ file: 'new.zpl', zpl: BROKEN });
  // The agent has just written the rest, so it only gets what has changed
  assert.deepEqual([result.verdict, result.saved, result.changes.length, result.zpl], ['clean', true, 1, undefined]);
  assert.match(text, /corrected and saved/);
  const [{ before, after: now }] = result.changes;
  assert.equal(load('new.zpl'), BROKEN.replace(before, now));

  const { result: right, text: saved } = await fix({ file: 'new.zpl', zpl: RIGHT }); // in place of the other one
  assert.deepEqual([right.verdict, right.saved, right.changes, load('new.zpl')], ['clean', true, [], RIGHT]);
  assert.match(saved, /new\.zpl is saved/);
  const { result: tried } = await fix({ file: 'tried.zpl', zpl: BROKEN, save: false });
  assert.deepEqual([tried.saved, tried.zpl.includes(now)], [false, true]);
  assert.ok(!readdirSync(folder).includes('tried.zpl'));

  const OVER = '^XA\n^FO40,40^A0N,60^FDTitle^FS\n^FO40,70^A0N,40^FDUnder it^FS\n^XZ\n';
  const { result: moved } = await fix({ file: 'new.zpl', zpl: OVER });
  assert.deepEqual([moved.verdict, moved.changes.map(({ id }) => id)], ['clean', ['text_overlaps']]);
});

toolTest('a new label is checked on paper of its own size', async (fix) => {
  const small = (length) => `^XA^PW406^LL${length}^FO20,150^A0N,40^FDText^FS^XZ`;
  const { result } = await fix({ zpl: small(160) });
  assert.deepEqual(
    result.changes.concat(result.left).map(({ id }) => id),
    ['cut_off']
  );
  assert.equal((await fix({ zpl: small(203) })).result.verdict, 'clean');
  const { result: told } = await fix({ zpl: small(160), paper: '2x1in' });
  assert.deepEqual(
    told.left.map(({ id }) => id),
    ['label_length_unused']
  );
});

toolTest('a large file is not in the answer', async (fix) => {
  write('image.zpl', `^XA^FO40,40^GFA,8000,8000,20,${'F0'.repeat(8000)}^FS^XZ`);
  assert.equal((await fix({ file: 'image.zpl' })).result.zpl, undefined);
});

toolTest('without a file, or with save: false, the new ZPL comes back', async (fix) => {
  write('kept.zpl', BROKEN);
  for (const args of [{ zpl: BROKEN }, { file: 'kept.zpl', save: false }]) {
    const { result, png } = await fix({ ...args, image: true });
    assert.deepEqual([result.verdict, result.saved], ['clean', false]);
    assert.ok(result.zpl.includes(result.changes[0].after));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [406, 609]); // a half, because a model pays for each dot
  }
  assert.equal(load('kept.zpl'), BROKEN);
});

toolTest('what it cannot correct is told, and the size of the paper counts', async (fix) => {
  const { result } = await fix({ zpl: '^XA^FO40,40^BEN,80^FD1234567890129^FS^XZ' });
  assert.deepEqual([result.verdict, result.changes, result.leftCount > 0], ['warnings', [], true]);
  const { result: small } = await fix({ zpl: RIGHT, paper: '2 x 1in, 203 dpi' });
  assert.notEqual(small.verdict, 'clean');
  await assert.rejects(fix({ zpl: RIGHT, paper: 'A4' }), /paper: must be like/);
  await assert.rejects(fix({}), /file, zpl or both/);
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
  await assert.rejects(fix({ file: '../new.zpl', zpl: RIGHT }), /must be in the folder/);
  await assert.rejects(fix({ file: 'notes.json', zpl: RIGHT }), /must be a label/);
  await assert.rejects(fix({ file: 'none/new.zpl', zpl: RIGHT }), /no such folder/);
  if (process.platform !== 'win32') {
    symlinkSync(path.join(parent, 'outside.zpl'), path.join(folder, 'link.zpl'));
    symlinkSync(path.join(parent, 'nothing.zpl'), path.join(folder, 'empty-link.zpl'));
    await assert.rejects(fix({ file: 'link.zpl', zpl: RIGHT }), /must be in the folder/);
    await assert.rejects(fix({ file: 'empty-link.zpl', zpl: RIGHT }), /no such folder/);
    assert.ok(!readdirSync(parent).includes('nothing.zpl'));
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
