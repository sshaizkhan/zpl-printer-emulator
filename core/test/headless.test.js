// Headless mode, as it runs in Docker
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', '..', 'desktop-server.js');
const windows = process.platform === 'win32'; // there, a signal ends a process at once

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

async function start(t, folder) {
  const port = await freePort();
  const env = { ...process.env, HOST: '127.0.0.1', PORT: port, CONFIG_DIR: path.join(folder, 'config') };
  const server = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => server.kill('SIGKILL'));
  await once(server.stdout, 'data');

  const stop = async () => {
    server.kill('SIGTERM');
    const [code] = await once(server, 'exit');
    assert.equal(code, 0);
  };
  // Resolves to the reply, which ends with ETX
  const send = async (zpl) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(zpl));
    let reply = '';
    for await (const data of sock) {
      reply += data;
      if (reply.includes('\x03')) break;
    }
    return reply;
  };
  return { stop, send };
}

const DIRECTORY = '^XA^HWE:*.*^XZ';

test('what is on drive E: survives a restart, and is saved before the end', { skip: windows }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-headless-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));

  const first = await start(t, folder);
  const large = `~DGE:LARGE.GRF,400000,100,${'5A'.repeat(400000)}`;
  await first.send(`^XA^DFE:FORM.ZPL^FS^FO9,9^FN1^FS^XZ~DGR:RAM.GRF,1,1,FF${large}~HI`);
  await first.stop();

  const second = await start(t, folder);
  const directory = await second.send(DIRECTORY);
  assert.match(directory, /E:FORM/);
  assert.match(directory, /E:LARGE/);
  assert.doesNotMatch(await second.send('^XA^HWR:*.*^XZ'), /R:RAM/);
  await second.send('^XA^IDE:FORM.ZPL^FS^XZ~HI');
  await second.stop();

  const third = await start(t, folder);
  assert.doesNotMatch(await third.send(DIRECTORY), /E:FORM/);
  await third.stop();
});
