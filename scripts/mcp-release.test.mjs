import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { findProblems, releaseNpm, releaseServer } from './mcp-release.mjs';

const read = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
const pkg = read('mcp-server/package.json');
const manifest = read('mcp-server/server.json');
const tarball = gzipSync('the files', { level: 9 });

/** npm and the MCP Registry, with what they have, what was published, and a time that only moves while it is waited. */
function createRegistries({ onNpm, files = tarball, registered, delay = 0 } = {}) {
  const state = { onNpm, registered, published: [] };
  let time = 0;
  let left = delay; // how often a new version is not found yet
  const answer = (body) => {
    if (!body || (state.published.length && left-- > 0)) return new Response(null, { status: 404 });
    return Response.json(body);
  };
  const publish = (name, key, body) => async () => {
    state.published.push(name);
    state[key] = body;
  };
  return {
    state,
    npm: publish('npm', 'onNpm', { ...pkg, dist: { tarball: 'https://registry.npmjs.org/files.tgz' } }),
    registry: publish('registry', 'registered', { server: manifest }),
    options: {
      fetchUrl: async (url) => {
        if (url.endsWith('.tgz')) return new Response(files);
        if (url.startsWith('https://registry.npmjs.org/zpl-printer-mcp/')) return answer(state.onNpm);
        assert.ok(url.startsWith('https://registry.modelcontextprotocol.io/'), url);
        return answer(state.registered);
      },
      now: () => time,
      pause: async (ms) => void (time += ms),
    },
  };
}
const fail = async () => {
  throw new Error('HTTP 502');
};
const npm = ({ options }, publish) => releaseNpm({ pkg, tarball, publish, ...options });
const registry = ({ options }, publish) => releaseServer({ pkg, manifest, publish, ...options });

test('the package, the manifest and the emulator fit together', () => {
  assert.deepEqual(findProblems(pkg, manifest, read('package.json').version), []);
  assert.ok(!pkg.private); // npm would refuse it
});

test('each difference is a problem', () => {
  const problemsWith = (change) => {
    const copies = structuredClone({ pkg, manifest });
    change(copies);
    return findProblems(copies.pkg, copies.manifest, pkg.version).join('\n');
  };
  assert.match(
    problemsWith((all) => (all.pkg.version = '1.0.0')),
    /version in package\.json is 1\.0\.0, not /
  );
  assert.match(
    problemsWith((all) => (all.manifest.version = '1.0.0')),
    /version in server\.json/
  );
  assert.match(
    problemsWith((all) => (all.manifest.packages[0].version = '1.0.0')),
    /version of the package/
  );
  assert.match(
    problemsWith((all) => (all.manifest.packages[0].identifier = 'other')),
    /identifier/
  );
  assert.match(
    problemsWith((all) => delete all.pkg.mcpName),
    /mcpName in package\.json is undefined/
  );
  assert.match(
    problemsWith((all) => (all.pkg.bin = { other: 'dist/index.js' })),
    /bin in/
  );
  assert.match(
    problemsWith((all) => (all.manifest.packages[0].transport.type = 'sse')),
    /transport/
  );
  assert.match(
    problemsWith((all) => (all.manifest.repository.subfolder = 'core')),
    /directory/
  );
  assert.match(
    problemsWith((all) => all.manifest.packages.push({})),
    /number of other packages/
  );
});

test('a dry run publishes nothing', async () => {
  const registries = createRegistries();
  assert.match(await npm(registries), /would be published/);
  assert.match(await registry(registries), /would be published there after npm/);
  assert.deepEqual(registries.state.published, []);
});

test('npm comes first, and each waits until its version is visible', async () => {
  const registries = createRegistries({ delay: 3 });
  assert.match(await npm(registries, registries.npm), /was published on npm/);
  assert.match(await registry(registries, registries.registry), /was published in the MCP Registry/);
  assert.deepEqual(registries.state.published, ['npm', 'registry']);
});

test('a version that npm does not show ends the release', async () => {
  const registries = createRegistries({ delay: Infinity });
  await assert.rejects(npm(registries, registries.npm), /is not visible on npm/);
  await assert.rejects(registry(registries, registries.registry), /is not on npm, so the MCP Registry cannot have it/);
  assert.deepEqual(registries.state.published, ['npm']);
});

test('after a failure of the MCP Registry, a retry does not publish on npm again', async () => {
  const registries = createRegistries();
  await npm(registries, registries.npm);
  await assert.rejects(registry(registries, fail), /HTTP 502/);
  assert.match(await npm(registries, registries.npm), /is on npm already, with the same files/);
  await registry(registries, registries.registry);
  assert.match(await registry(registries, registries.registry), /is in the MCP Registry already/);
  assert.deepEqual(registries.state.published, ['npm', 'registry']);
});

test('the same files are accepted also if they are compressed in another way', async () => {
  const registries = createRegistries({ files: gzipSync('the files', { level: 0 }) });
  await npm(registries, registries.npm);
  assert.match(await npm(registries), /with the same files/);
});

test('another package with this version is refused', async () => {
  const otherFiles = createRegistries({ files: gzipSync('other files') });
  await assert.rejects(npm(otherFiles, otherFiles.npm), /has other files/);

  const otherOwner = createRegistries({ onNpm: { ...pkg, mcpName: 'io.github.other/server' } });
  await assert.rejects(npm(otherOwner, otherOwner.npm), /has the mcpName io\.github\.other\/server/);
  await assert.rejects(registry(otherOwner, otherOwner.registry), /has the mcpName/);
  assert.deepEqual(otherOwner.state.published, []);

  const otherServer = createRegistries({ onNpm: pkg, registered: { server: { ...manifest, packages: [] } } });
  await assert.rejects(registry(otherServer, otherServer.registry), /has other data under "packages"/);
});

test('no answer is not taken for a version that is missing', async () => {
  const registries = createRegistries();
  registries.options.fetchUrl = async () => new Response(null, { status: 503 });
  await assert.rejects(npm(registries, registries.npm), /HTTP 503/);
  await assert.rejects(registry(registries, registries.registry), /HTTP 503/);
  assert.deepEqual(registries.state.published, []);
});
