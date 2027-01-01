/** Starts the built server as a client does, and talks to it over its pipes. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { bundle } from '../build.mjs';
import { withServer as connect } from './client.mjs';

const BUILT = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const LABEL = '^XA^FO40,40^A0N,40,40^FDx^FS^XZ';
const DEADLINE = { timeout: 60000 };
const MIB = 1024 * 1024;

let folder; // not in the repository, so the bundle has to have everything
let withTestTools;

before(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'zpl-mcp-'));
  await bundle(folder, fileURLToPath(new URL('tools.mjs', import.meta.url)));
  withTestTools = path.join(folder, 'index.js');
});
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

const withServer = (use, { entry = withTestTools, ...others } = {}) => connect({ args: [entry], ...others }, use);

const call = (client, name, args = {}, options) => client.callTool({ name, arguments: args }, options);

async function assertRefused(answer, code, message = /./) {
  const { isError, structuredContent, content } = await answer;
  assert.equal(isError, true);
  assert.equal(structuredContent.contract, 1);
  assert.equal(structuredContent.error.code, code);
  assert.match(structuredContent.error.message, message);
  assert.equal(content[0].text, `${code}: ${structuredContent.error.message}`);
}

async function assertWorks(client) {
  const { isError, structuredContent, content } = await call(client, 'test_draw', { zpl: LABEL });
  assert.ok(!isError, content[0].text);
  assert.deepEqual(structuredContent, { contract: 1, labels: 1 });
  const png = Buffer.from(content[1].data, 'base64');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [812, 1218]);
}

/** Starts the server without a client. ended resolves to its exit code and output. */
function runRaw(entry, { input = '', env = {} } = {}) {
  const server = spawn(process.execPath, [entry], { cwd: tmpdir(), env: { ...process.env, ...env } });
  const timer = setTimeout(() => server.kill('SIGKILL'), 20000);
  const output = { stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) server[name].on('data', (chunk) => (output[name] += chunk));
  server.stdin.on('error', () => {}); // it can end before it has read everything
  server.stdin.write(input);
  const ended = once(server, 'close').then(([code]) => {
    clearTimeout(timer);
    return { code, ...output };
  });
  const waitFor = async (text) => {
    while (!output.stdout.includes(text)) await Promise.race([once(server.stdout, 'data'), ended.then(assert.fail)]);
  };
  return { stdin: server.stdin, waitFor, ended };
}

const toLine = (message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`;
const INITIALIZE = toLine({
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } },
});

describe('the built server', DEADLINE, () => {
  test('starts, and has its tools', () =>
    withServer(
      async (client) => {
        const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
        assert.deepEqual(client.getServerVersion(), { name: 'zpl-printer', version });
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
        await assert.rejects(call(client, 'test_draw', { zpl: LABEL }), /There is no tool test_draw/);
      },
      { entry: BUILT }
    ));

  test('ends with its input, and only writes messages to the output', async () => {
    const { stdin, waitFor, ended } = runRaw(BUILT, { input: INITIALIZE });
    await waitFor('"id":1');
    stdin.write(`no JSON ^FDsecret^FS\n${toLine({ id: 2, method: 'tools/list' })}`);
    await waitFor('"id":2');
    stdin.end();
    const { code, stdout, stderr } = await ended;
    assert.equal(code, 0);
    const messages = stdout.trimEnd().split('\n');
    assert.deepEqual(
      messages.map((line) => JSON.parse(line).id),
      [1, 2]
    );
    assert.doesNotMatch(stderr, /secret/);
  });

  test('does not start with a limit that is not valid', async () => {
    const { code, stdout, stderr } = await runRaw(BUILT, { env: { ZPL_MCP_MAX_CALLS: '101' } }).ended;
    assert.deepEqual([code, stdout], [1, '']);
    assert.match(stderr, /ZPL_MCP_MAX_CALLS must be a whole number between 1 and 100, not "101"/);
  });

  test('closes the connection when a message never ends', async () => {
    const { code, stdout, stderr } = await runRaw(BUILT, { input: 'x'.repeat(8 * MIB) }).ended;
    assert.deepEqual([code, stdout], [1, '']);
    assert.match(stderr, /at most 7340032 bytes/);
    assert.doesNotMatch(stderr, /xxx/);
  });
});

test('the bundle is only made of core/ and mcp-server/', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const inputs = await bundle(path.join(folder, 'inputs'));
  const folders = new Set(inputs.map((file) => path.relative(root, file).split(path.sep)[0]));
  assert.deepEqual([...folders].sort(), ['core', 'mcp-server']);
});

describe('calls', { ...DEADLINE, concurrency: 2 }, () => {
  for (const mode of ['legacy', 'auto']) {
    test(`list the tools, draw a label and refuse wrong arguments (protocol: ${mode})`, () =>
      withServer(
        async (client) => {
          const { tools } = await client.listTools(); // the client compares results with their schemas from now on
          const draw = tools.find(({ name }) => name === 'test_draw');
          assert.deepEqual(draw.inputSchema.required, ['zpl']);
          assert.equal(draw.inputSchema.additionalProperties, false);
          assert.deepEqual(draw.annotations, { readOnlyHint: true, openWorldHint: false });
          await assertWorks(client);
          const refuse = (args, message) =>
            assertRefused(call(client, 'test_draw', args), 'invalid_arguments', message);
          await refuse({}, /^zpl: /);
          await refuse({ zpl: 1 }, /^zpl: /);
          await refuse({ zpl: LABEL, paper: { density: 10 } }, /^paper\.density: must be 6, 8, 12 or 24$/);
          await refuse({ zpl: LABEL, paper: { width: 100 } }, /width must be above 0 and at most 15 inches/);
          for (const extra of [{ path: '/etc/passwd' }, { url: 'http://localhost' }, { host: '::' }, { port: 1 }]) {
            await refuse({ zpl: LABEL, ...extra }, /nrecognized/);
            await refuse({ zpl: LABEL, paper: extra }, /nrecognized/);
          }
          await assert.rejects(call(client, 'no_tool'), /There is no tool no_tool/);
          await assertWorks(client);
        },
        { options: { versionNegotiation: { mode } } }
      ));
  }

  test('never ask a Labelary server', async () => {
    let requests = 0;
    const labelary = http.createServer((req, res) => res.end(String(++requests))).listen(0, '127.0.0.1');
    await once(labelary, 'listening');
    try {
      await withServer(assertWorks, { env: { LABELARY_URL: `http://127.0.0.1:${labelary.address().port}` } });
      assert.equal(requests, 0);
    } finally {
      labelary.close();
    }
  });

  test('fail without a word about the label', async () => {
    const errors = await withServer(async (client) => {
      const answer = await call(client, 'test_fail', { zpl: '^XA^FDsecret\n    at secret^XZ' });
      await assertRefused(answer, 'internal_error');
      assert.doesNotMatch(JSON.stringify(answer), /secret/);
      await assertWorks(client);
    });
    assert.match(errors, /test_fail has failed: Error/);
    assert.doesNotMatch(errors, /secret/);
  });
});

describe('limits', { ...DEADLINE, concurrency: 2 }, () => {
  /** A call that is just allowed, one that is just not, and one after them. */
  const boundary = (title, env, name, accepted, refused, message) =>
    test(title, () =>
      withServer(
        async (client) => {
          const { isError, content } = await call(client, name, accepted);
          assert.ok(!isError, content[0].text);
          await assertRefused(call(client, name, refused), 'limit_exceeded', message);
          await assertWorks(client);
        },
        { env }
      )
    );
  const padded = (bytes) => LABEL + ' '.repeat(bytes - LABEL.length);

  boundary(
    'text in the arguments, as it is by default',
    {},
    'test_draw',
    { zpl: padded(MIB) },
    { zpl: padded(MIB + 1) },
    /has 1048577 bytes, and at most 1048576 are allowed\. ZPL_MCP_MAX_INPUT_BYTES/
  );
  boundary(
    'text counts in bytes',
    { ZPL_MCP_MAX_INPUT_BYTES: String(LABEL.length + 20) },
    'test_draw',
    { zpl: LABEL + 'é'.repeat(10) },
    { zpl: LABEL + 'é'.repeat(11) },
    /are allowed/
  );

  const paper = { width: 4, height: 6, density: 12 }; // 1200 x 1800 dots
  for (const [limit, isAccepted] of [
    [2160000, true],
    [2159999, false],
  ]) {
    test(`an image of 2160000 dots, if ${limit} are allowed`, () =>
      withServer(
        async (client) => {
          const answer = await call(client, 'test_draw', { zpl: LABEL, paper });
          if (isAccepted) assert.ok(!answer.isError, answer.content[0].text);
          else await assertRefused(answer, 'limit_exceeded', /1200 x 1800 dots has 2160000 dots, and at most 2159999/);
          await assertWorks(client);
        },
        { env: { ZPL_MCP_MAX_PIXELS: String(limit) } }
      ));
  }
  boundary(
    'an image that ZPL makes longer, also if it is only stored',
    {},
    'test_draw',
    { zpl: '^XA^MNN^LL10000^FO1,1^FDx^FS^XZ', paper: { density: 24 } },
    { zpl: '^XA^MNN^LL12000^FO1,1^FDx^FS^ISE:A.GRF,N^XZ', paper: { density: 24 } },
    /2400 x 12000 dots/
  );

  const image = (bytes) => {
    const data = deflateSync(Buffer.alloc(bytes)).toString('base64');
    return `^XA^FO1,1^GFA,${bytes},${bytes},100,:Z64:${data}:0000^FS${LABEL.slice(3)}`;
  };
  boundary(
    'an image that is small until it is unpacked',
    { ZPL_MCP_MAX_EXPANDED_BYTES: '1000000' },
    'test_check',
    { zpl: image(990000) },
    { zpl: image(1000001) },
    /more than 1000000 bytes/
  );
  const recall = (times) => `^XA^DFR:A^FS${'^FO1,1^FDx^FS'.repeat(1000)}^XZ^XA${'^XFR:A^FS'.repeat(times)}^XZ`;
  for (const name of ['test_draw', 'test_check']) {
    boundary(
      `a stored format that is recalled many times (${name})`,
      { ZPL_MCP_MAX_EXPANDED_BYTES: '50000' },
      name,
      { zpl: recall(3) },
      { zpl: recall(4) },
      /more than 50000 bytes/
    );
  }

  const overhead = JSON.stringify({ structuredContent: { contract: 1 }, content: [{ type: 'text', text: '' }] }).length;
  boundary(
    'the response',
    { ZPL_MCP_MAX_RESPONSE_BYTES: '20000' },
    'test_text',
    { characters: 20000 - overhead },
    { characters: 20001 - overhead },
    /has 20001 bytes, and at most 20000/
  );

  test('static text comes while a label is drawn, and has the same limits', () =>
    withServer(
      async (client) => {
        let isDrawn = false;
        const drawing = call(client, 'test_work', { ms: 1500 }).then(() => (isDrawn = true));
        const answer = await call(client, 'test_static', {});
        assert.deepEqual([answer.isError, answer.structuredContent, isDrawn], [undefined, { contract: 1 }, false]);
        await assertRefused(call(client, 'test_static', { characters: 20001 - overhead }), 'limit_exceeded', /20001/);
        await assertRefused(call(client, 'test_static', { characters: 'x' }), 'invalid_arguments', /^characters: /);
        assert.equal(isDrawn, false);
        await drawing;
      },
      { env: { ZPL_MCP_MAX_RESPONSE_BYTES: '20000' } }
    ));

  test('calls at the same time', () =>
    withServer(
      async (client) => {
        const calls = [200, 1, 1, 1].map((ms) => call(client, 'test_work', { ms }));
        await assertRefused(calls.pop(), 'limit_exceeded', /has 4 calls at the same time, and at most 3/);
        for (const answer of await Promise.all(calls)) assert.ok(!answer.isError);
        await assertWorks(client);
      },
      { env: { ZPL_MCP_MAX_CALLS: '3' } }
    ));

  test('time, also for a call that waits behind one that is stopped', () =>
    withServer(
      async (client) => {
        const allowed = await call(client, 'test_work', { ms: 1000 });
        assert.ok(!allowed.isError);
        const [forever, next] = [call(client, 'test_work'), assertWorks(client)];
        await assertRefused(forever, 'timeout', /longer than 3000 ms/);
        await next;
      },
      { env: { ZPL_MCP_TIMEOUT_MS: '3000' } }
    ));

  test('time, while WebAssembly draws', () =>
    withServer(
      async (client) => {
        const started = Date.now();
        await assertRefused(call(client, 'test_draw', { zpl: recall(300) }), 'timeout'); // it needs 6 seconds or more
        assert.ok(Date.now() - started < 5000);
        await assertWorks(client);
      },
      { env: { ZPL_MCP_TIMEOUT_MS: '2500' } }
    ));

  test('memory', () =>
    withServer(async (client) => {
      await assertRefused(call(client, 'test_memory'), 'limit_exceeded', /1610612736 bytes of memory/);
      await assertWorks(client);
    }));
});

describe('a call that is cancelled', DEADLINE, () => {
  test('ends at once, whether it runs or waits', () =>
    withServer(async (client) => {
      const controllers = [new AbortController(), new AbortController()];
      const rejected = controllers.map(({ signal }) => assert.rejects(call(client, 'test_work', {}, { signal })));
      const next = assertWorks(client);
      await new Promise((resolve) => setTimeout(resolve, 500));
      for (const controller of controllers.reverse()) controller.abort();
      await Promise.all(rejected);
      await next; // both would have run forever
    }));

  test('does not keep the server when its input ends', async () => {
    const { stdin, waitFor, ended } = runRaw(withTestTools, { input: INITIALIZE });
    await waitFor('"id":1');
    stdin.write(toLine({ id: 2, method: 'tools/call', params: { name: 'test_work', arguments: {} } }));
    await new Promise((resolve) => setTimeout(resolve, 500));
    stdin.end();
    const { code, stdout } = await ended;
    assert.equal(code, 0);
    assert.equal(stdout.trimEnd().split('\n').length, 1);
  });
});
