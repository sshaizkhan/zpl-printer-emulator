/** Tests write_labels with the built server. core/test/compose.test.js tests the labels themselves. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ask, withServer } from './client.mjs';

const BUILT = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const MAX_DEFINITION = 1500; // characters. The agent pays for them in every request
const PAPER = '4x2in 203dpi';

const folder = mkdtempSync(path.join(tmpdir(), 'write-labels-'));
after(() => rmSync(folder, { recursive: true, maxRetries: 5 }));
const load = (name) => readFileSync(path.join(folder, name), 'utf8');

const toolTest = (title, use) =>
  test(title, { timeout: 60000 }, async () => {
    const start = { args: [BUILT], cwd: folder, env: { ZPL_MCP_ALL_TOOLS: '' } };
    const errors = await withServer(start, (client) => use((args) => ask(client, 'write_labels', args), client));
    assert.equal(errors, '');
  });

toolTest('it is small', async (write, client) => {
  const { tools } = await client.listTools();
  const { name, description, inputSchema, annotations } = tools.find((tool) => tool.name === 'write_labels');
  assert.equal(annotations.readOnlyHint, false);
  const { length } = JSON.stringify({ name, description, input_schema: inputSchema });
  assert.ok(length <= MAX_DEFINITION, `It has ${length} characters`);
});

toolTest('the labels are saved, and the answer does not repeat them', async (write) => {
  const { result, text } = await write({ file: 'two.zpl', paper: PAPER, layout: '# One\n[code128 A-1]\n===\nTwo' });
  const { contract, ...rest } = result;
  assert.deepEqual(rest, {
    saved: true,
    labels: 2,
    unchecked: 0,
    skipped: [],
    skippedCount: 0,
    left: [],
    leftCount: 0,
  });
  assert.equal(
    text,
    'two.zpl is saved with 2 labels. Everything fits, all sizes are as the layout asks, and each barcode can be read. Nothing is left to do or to look at.'
  );
  const zpl = load('two.zpl');
  assert.equal(zpl.match(/\^XA/g).length, 2);
  assert.match(zpl, /\^PW812\^LL406/);

  const told = await write({ paper: PAPER, layout: 'Store at > 5 C' });
  assert.match(told.text, /At the right: > 5 C\. Write &gt; if/);

  const shown = await write({ paper: PAPER, layout: 'One' });
  assert.equal(shown.result.saved, false);
  assert.ok(shown.text.endsWith(shown.result.zpl));
});

toolTest('a table gives a label for each row', async (write) => {
  const data = 'name;price\n"Tea; green";$3.20\nMilk;$1.10\n';
  const { result } = await write({
    file: 'table.zpl',
    paper: PAPER,
    font: 40,
    layout: `# {name}\n{price}\n@data\n${data}`,
  });
  assert.equal(result.labels, 2);
  for (const text of ['Tea; green', '$3.20', 'Milk']) assert.ok(load('table.zpl').includes(`^FD${text}^FS`));
});

test('what is wrong is told, and nothing is saved', { timeout: 60000 }, async () => {
  writeFileSync(path.join(folder, 'wrong.zpl'), 'as it was');
  await withServer({ args: [BUILT], cwd: folder, env: { ZPL_MCP_ALL_TOOLS: '' } }, async (client) => {
    const full = { file: 'wrong.zpl', paper: PAPER };
    const withData = (data, layout = '{name}') => ({ layout: `${layout}\n@data\n${data}` });
    for (const [changes, problem] of [
      [{ layout: '[ean13 4006381333932]' }, /invalid_arguments: layout: Line 1: the check digit/],
      [{ layout: 'Too large', font: 2000 }, /no room/],
      [withData('name'), /data: it needs a line/],
      [withData(`name\n${'A\n'.repeat(501)}`), /limit_exceeded: There are 501 labels/],
      [withData(`id\n${'A\n'.repeat(500)}`, 'One\n===\n{id}'), /limit_exceeded: There are 501 labels/],
      [withData('name,lot\nApple,12\n,13\nPear,14'), /data: row 2: its label would be empty/],
      [withData('name,lot\n,'), /data: it needs a line/],
      [withData('id,name\n1,Bob\n2,"May\n3,Jill'), /data: row 2: a quote is not closed/],
      [withData('id,name\n1,May,discarded'), /data: row 1: it has 3 values for 2 columns/],
      [withData('name,name\nA-1,B-2'), /data: columns 1 and 2 have the same name/],
      [withData('Name, name \nA-1,B-2'), /data: columns 1 and 2 have the same name/],
      [{ file: '../wrong.zpl', layout: 'A' }, /must be in the folder/],
      [{ paper: '40x40in', layout: 'A' }, /paper/],
      [{ paper: 'large', layout: 'A' }, /must be like 4x6in 203dpi/],
    ]) {
      const { isError, content } = await client.callTool({ name: 'write_labels', arguments: { ...full, ...changes } });
      assert.equal(isError, true, JSON.stringify(changes).slice(0, 80));
      assert.match(content[0].text, problem);
    }
  });
  assert.equal(load('wrong.zpl'), 'as it was');
});

toolTest(
  'a label that is too large to check is saved, and the answer does not say that it can be read',
  async (write) => {
    const layout = '[qr PRODUCT123]';
    const { result, text } = await write({ file: 'large.zpl', paper: '7x7in 600dpi', layout });
    const skipped = ['layout', 'scan'].map((check) => ({ label: 1, check, reason: 'too_large' }));
    assert.deepEqual(
      result.skipped.map(({ message, ...part }) => part),
      skipped
    );
    assert.deepEqual([result.saved, result.skippedCount, result.unchecked, result.leftCount], [true, 2, 0, 0]);
    assert.match(
      text,
      /Not checked, 2 in all:\nLabel 1: whether all of it fits\. The label is too large\nLabel 1: whether/
    );
    assert.doesNotMatch(text, /can be read, so|no time/);

    const small = await write({ paper: PAPER, layout });
    assert.match(small.text, /each barcode can be read/);
  }
);
