// The web server as Docker starts it: its variables, and what is there after a restart
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { ZplPrinter } = require('../../../js-client');

let folder;
beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-start-'))));
afterEach(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

function run(t, variables) {
  const env = { ...process.env, CONFIG_DIR: folder, PASSWORD: '', LABELARY_URL: '', ...variables };
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], { env });
  t.after(() => server.kill('SIGKILL'));
  server.output = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (data) => (server.output += data));
  return server;
}

async function freePort() {
  const server = net.createServer().listen(0, '0.0.0.0');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Starts the server, and resolves to what use() does with its address. */
async function withServer(t, variables, use) {
  const PORT = await freePort();
  const server = run(t, { PORT, ...variables });
  while (!server.output.includes('running on')) await once(server.stdout, 'data');
  const result = await use(`http://127.0.0.1:${PORT}/api`);
  server.kill();
  await once(server, 'close');
  return result;
}

const getJson = async (url) => (await fetch(url)).json();

test('variables count at the first start, also when nothing is changed', async (t) => {
  const size = async (variables) =>
    withServer(t, variables, async (url) => {
      const { width, height, unit, density } = await getJson(`${url}/config`);
      return [width, height, unit, density];
    });
  const first = ['50', '30', '3', '12'];
  assert.deepEqual(await size({ WIDTH: '50', HEIGHT: '30', UNIT: 'mm', DENSITY: '12' }), first);
  assert.deepEqual(await size({}), first);
  assert.deepEqual(await size({ WIDTH: '20', HEIGHT: '20', UNIT: 'mm' }), first);

  // After a damaged file, it is a first start again
  fs.writeFileSync(path.join(folder, 'config.json'), '{"printers":[');
  const second = ['3', '1', '1', '8'];
  assert.deepEqual(await size({ WIDTH: '3', HEIGHT: '1' }), second);
  assert.deepEqual(await size({}), second);
});

test('a client is told that settings are not saved', async (t) => {
  fs.mkdirSync(path.join(folder, 'config.json.tmp')); // so that nothing can be written there
  await withServer(t, {}, async (url) => {
    const [error] = (await getJson(`${url}/status`)).saveErrors;
    assert.match(error, /^Settings not saved: EISDIR/);
    await fetch(`${url}/labels`, { method: 'DELETE' }); // these are errors of labels
    assert.deepEqual((await getJson(`${url}/status`)).saveErrors, [error]);
    fs.rmdirSync(path.join(folder, 'config.json.tmp'));
    const headers = { 'Content-Type': 'application/json' };
    await fetch(`${url}/config`, { method: 'POST', headers, body: '{"width":"3"}' });
    assert.equal((await getJson(`${url}/status`)).saveErrors, undefined);
  });
});

test('two emulators at once give their new printers different ports', async (t) => {
  const other = path.join(folder, 'other');
  await withServer(t, {}, (one) =>
    withServer(t, { CONFIG_DIR: other }, async (two) => {
      const urls = [one, two].map((url) => url.replace('/api', ''));
      for (let i = 0; i < 20; i++) {
        const printers = await Promise.all(urls.map((url) => ZplPrinter.create(url)));
        const configs = await Promise.all(printers.map((printer) => printer.config()));
        assert.notEqual(configs[0].port, configs[1].port);
        for (const printer of printers) await printer.remove();
      }
    })
  );
});

test('a wrong port is refused, and an empty one is not set', async (t) => {
  for (const PORT of ['80a', '-1', '0x1000', '0', '65536', '1.5', ' ']) {
    const server = run(t, { PORT });
    const [code] = await once(server, 'close');
    assert.equal(code, 1, PORT);
    assert.match(server.output, new RegExp(`PORT must be a whole number between 1 and 65535, not "${PORT}"`));
  }
  const server = run(t, { PORT: '' });
  while (!/running on|EADDRINUSE/.test(server.output)) await once(server.stdout, 'data').catch(() => {});
  assert.match(server.output, /:4000/); // also if another program uses it
  server.kill();
  if (server.exitCode === null && server.signalCode === null) await once(server, 'close');
});

test(
  'the health check of the Docker image asks at the port of the server, also with an empty PORT',
  { skip: process.platform === 'win32' },
  () => {
    const dockerfile = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'Dockerfile'), 'utf8');
    const [, address] = /^HEALTHCHECK[^]*?(http:\S+)/m.exec(dockerfile);
    for (const [PORT, port] of [
      ['', 4000],
      ['8080', 8080],
    ]) {
      const asked = execFileSync('/bin/sh', ['-c', `printf %s ${address}`], { env: { PORT }, encoding: 'utf8' });
      assert.equal(asked, `http://127.0.0.1:${port}/api/health`);
    }
  }
);
