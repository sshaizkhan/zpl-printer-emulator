// Gives the same labels to the MCP server on this machine and to the one in its Docker image, without internet access,
// and checks that the answers and images are equal.
// Usage: node scripts/smoke-mcp.mjs <image> <index.js of the package>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ask, withServer } from '../mcp-server/test/client.mjs';

const [image, server] = process.argv.slice(2);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const { cases } = JSON.parse(readFileSync(new URL('../fixtures/tools.json', import.meta.url), 'utf8'));
const CODE = { type: 'code128', data: '0012345678' };

/** The names of the tools, and their answers for each label. */
async function collect(start) {
  const answers = [];
  const errors = await withServer(start, async (client) => {
    const { tools } = await client.listTools();
    answers.push(tools);
    for (const { id, zpl } of cases) {
      for (const [name, args] of [
        ['validate_label', { zpl }],
        ['render_label', { zpl }],
        ['scan_barcodes', { zpl, expected: [CODE] }],
      ]) {
        // Some labels have nothing to draw. That error must be the same too
        const answer = await ask(client, name, args).catch(({ message }) => ({ message }));
        answers.push({ id, name, ...answer });
      }
    }
  });
  assert.equal(errors, '');
  return answers;
}

const { Config: config } = JSON.parse(docker('image', 'inspect', image))[0];
assert.equal(config.User, 'node');
assert.ok(!config.ExposedPorts && !config.Volumes);
docker('run', '--rm', '--network', 'none', '--entrypoint', 'ls', image, '/app/package/dist/licenses/THIRD_PARTY.txt');

const name = `zpl-mcp-smoke-${process.pid}`;
const options = ['--rm', '-i', '-e', 'ZPL_MCP_ALL_TOOLS=true', '--network', 'none', '--read-only', '--name', name];
const [local, contained] = await Promise.all([
  collect({ args: [path.resolve(server)] }),
  collect({ command: 'docker', args: ['run', ...options, image] }),
]);
assert.deepEqual(contained, local);
const images = contained.filter(({ png }) => png);
assert.ok(images.length > 0);
assert.ok(contained.some(({ result }) => result?.verdict === 'matched'));
console.log(`${contained.length - 1} answers and ${images.length} images are equal`);

// The client has only closed the input
const isLeft = () => docker('ps', '--all', '--quiet', '--filter', `name=${name}`);
for (let i = 0; i < 50 && isLeft(); i++) await sleep(100);
assert.equal(isLeft(), '');

const id = docker('run', '-d', '-i', '--network', 'none', image);
try {
  await sleep(1000);
  const start = Date.now();
  docker('stop', id);
  assert.ok(Date.now() - start < 8000, 'It does not stop when Docker asks it to');
} finally {
  docker('rm', '-f', id);
}
console.log('The container ends with its input, and when Docker stops it');
