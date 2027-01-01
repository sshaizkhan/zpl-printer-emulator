/** Checks what docs/mcp.md tells people to copy. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { withServer } from './client.mjs';

const ROOT = new URL('../../', import.meta.url);
const read = (file) => readFileSync(new URL(file, ROOT), 'utf8').replaceAll('\r\n', '\n');
const guide = read('docs/mcp.md');
const blocksOf = (language) =>
  [...guide.matchAll(new RegExp(`\`\`\`${language}\\n(.*?)\`\`\``, 'gs'))].map(([, text]) => text);
const PUBLISHED = { command: 'npx', args: ['-y', 'zpl-printer-mcp@6'] };

test('the server starts with each configuration', { timeout: 60000 }, async () => {
  const root = fileURLToPath(ROOT).replaceAll('\\', '/').replace(/\/$/, '');
  const toReal = (text) => text.replaceAll('/path/to/zpl-printer-emulator', root);
  const [vscode, cursor] = blocksOf('json').map((text) => JSON.parse(toReal(text)));
  const [codex] = blocksOf('toml').map(toReal);
  const servers = [
    vscode.servers['zpl-printer'],
    cursor.mcpServers['zpl-printer'],
    { command: /^command = (".*")$/m.exec(codex)[1], args: /^args = (\[.*\])$/m.exec(codex)[1] },
  ];
  servers[2] = { command: JSON.parse(servers[2].command), args: JSON.parse(servers[2].args) };
  for (const { command, args } of servers) {
    const errors = await withServer({ command, args, env: { ZPL_MCP_ALL_TOOLS: '' } }, async (client) => {
      assert.deepEqual(
        (await client.listTools()).tools.map(({ name }) => name),
        ['fix_label', 'write_labels']
      );
    });
    assert.equal(errors, '');
  }
});

test('the links have the configuration of the package', () => {
  const [vscode, cursor] = blocksOf('text').map((text) => text.trim());
  assert.ok(vscode.startsWith('vscode:mcp/install?'));
  assert.deepEqual(JSON.parse(decodeURIComponent(vscode.split('?')[1])), { name: 'zpl-printer', ...PUBLISHED });
  const { protocol, searchParams } = new URL(cursor);
  assert.equal(protocol, 'cursor:');
  assert.equal(searchParams.get('name'), 'zpl-printer');
  assert.deepEqual(JSON.parse(Buffer.from(searchParams.get('config'), 'base64').toString()), PUBLISHED);
});

test('the labels of the example are those of the fixtures', () => {
  const { cases } = JSON.parse(read('fixtures/tools.json'));
  for (const [file, wanted] of [
    ['before', 'shipping-broken'],
    ['after', 'shipping-fixed'],
  ]) {
    assert.equal(read(`examples/mcp/labels/${file}.zpl`), cases.find(({ id }) => id === wanted).zpl);
  }
});
