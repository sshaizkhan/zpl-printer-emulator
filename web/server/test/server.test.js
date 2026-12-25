// End-to-end tests: run the real server against a fake Labelary service.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const RENDER_MS = 400;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let labelary, server, base, tcpPort, configDir, labelDir;

const listen = (srv) =>
  new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));

async function freePort() {
  const srv = net.createServer();
  const port = await listen(srv);
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function api(method, url, body, type = 'application/json') {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': type },
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const printed = async () => (await api('GET', '/api/labels')).body.map((l) => l.zpl).reverse();

async function connect() {
  const sock = net.connect(tcpPort, '127.0.0.1');
  sock.received = '';
  sock.on('data', (d) => (sock.received += d));
  await new Promise((resolve, reject) => sock.once('connect', resolve).once('error', reject));
  return sock;
}

before(async () => {
  labelary = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => setTimeout(() => res.end('fake-png'), RENDER_MS));
  });
  const labelaryPort = await listen(labelary);

  configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-config-'));
  labelDir = path.join(configDir, 'labels');
  const httpPort = await freePort();
  tcpPort = await freePort();
  base = `http://127.0.0.1:${httpPort}`;
  server = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: {
      ...process.env,
      PORT: String(httpPort),
      CONFIG_DIR: configDir,
      LABELARY_URL: `http://127.0.0.1:${labelaryPort}`,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 50; i++) {
    if (await fetch(base + '/api/config').then(() => true, () => false)) break;
    await wait(100);
  }
  await api('POST', '/api/config', { port: String(tcpPort), host: '127.0.0.1' });
  assert.equal((await api('POST', '/api/tcp/start')).status, 200);
});

after(() => {
  server?.kill();
  labelary?.close();
  fs.rmSync(configDir, { recursive: true, force: true });
});

beforeEach(() => api('DELETE', '/api/labels'));

for (const gap of [200, 450]) {
  test(`a label sent ${gap} ms after another is neither lost nor duplicated`, async () => {
    const sock = await connect();
    sock.write('^XA^FDA^FS^XZ');
    await wait(gap);
    sock.write('^XA^FDB^FS^XZ');
    await wait(3 * RENDER_MS);
    sock.destroy();
    assert.deepEqual(await printed(), ['^XA^FDA^FS^XZ', '^XA^FDB^FS^XZ']);
  });
}

test('a status query is answered while a label is still rendering', async () => {
  const sock = await connect();
  sock.write('^XA^FDA^FS^XZ~HS');
  await wait(250);
  assert.match(sock.received, /^\x02030,/);
  assert.deepEqual(await printed(), []);
  await wait(RENDER_MS);
  sock.destroy();
  assert.equal((await printed()).length, 1);
});

test('driver output that does not start with ^ or ~ is left intact', async () => {
  const zpl = 'CT~~CD,~CC^~CT~^XA^PW812^FO50,50^A0N,50,50^FDInvoice 12345^FS^PQ1,0,1,Y^XZ';
  await api('POST', '/api/print', zpl, 'text/plain');
  assert.deepEqual(await printed(), [zpl]);
});

test('base64 encoded labels are still decoded', async () => {
  const zpl = '^XA^FDé^FS^XZ';
  await api('POST', '/api/print', Buffer.from(zpl).toString('base64'), 'text/plain');
  assert.deepEqual(await printed(), [zpl]);
});

test('starting on a port that is in use fails and leaves the printer off', async () => {
  const { printer } = (await api('POST', '/api/printers', {})).body;
  const url = `/api/printers/${printer.id}`;
  await api('POST', `${url}/config`, { port: String(tcpPort), host: '127.0.0.1' });
  const start = await api('POST', `${url}/tcp/start`);
  assert.equal(start.status, 409);
  assert.match(start.body.error, /EADDRINUSE/);
  assert.equal((await api('GET', `${url}/config`)).body.isOn, false);
  await api('DELETE', url);
});

test('an invalid port is rejected', async () => {
  for (const port of ['99999', '0', '', 'abc']) {
    assert.equal((await api('POST', '/api/config', { port })).status, 400);
  }
  assert.equal((await api('GET', '/api/config')).body.port, String(tcpPort));
});

test('saving settings from a stale form keeps the counter and on/off state', async () => {
  const stale = (await api('GET', '/api/config')).body;
  await api('POST', '/api/config', { saveLabels: true, path: labelDir });
  await api('POST', '/api/print', '^XA^FDone^FS^XZ', 'text/plain');
  await api('POST', '/api/config', { ...stale, isOn: false, saveLabels: true, path: labelDir });
  await api('POST', '/api/print', '^XA^FDtwo^FS^XZ', 'text/plain');
  await api('POST', '/api/config', { saveLabels: false });
  assert.deepEqual(fs.readdirSync(labelDir).sort(), ['LBL000001.raw', 'LBL000002.raw']);
  assert.equal((await api('GET', '/api/config')).body.isOn, true);
});

test('printing without a text body is a client error', async () => {
  assert.equal((await api('POST', '/api/print', 'a=1', 'application/x-www-form-urlencoded')).status, 400);
});

test('a fault holds labels until it is cleared through the API', async () => {
  const zpl = '^XA^FDheld^FS^XZ';
  await api('POST', '/api/config', { zplPaperOut: true });
  const held = { waiting: 1, heldBy: ['zplPaperOut'], reason: 'paper out' };
  assert.deepEqual((await api('POST', '/api/print', zpl, 'text/plain')).body, { success: true, response: '', ...held });
  assert.deepEqual((await api('GET', '/api/status')).body, held);
  assert.deepEqual(Object.values((await api('GET', '/api/printers')).body.printStatuses), [held]);
  assert.deepEqual(await printed(), []);

  await api('POST', '/api/config', { zplPaperOut: false });
  await wait(2 * RENDER_MS);
  assert.deepEqual((await api('GET', '/api/status')).body, { waiting: 0, heldBy: [], reason: '' });
  assert.deepEqual(await printed(), [zpl]);
});

test('the print API returns what the printer answers', async () => {
  await api('POST', '/api/config', { serialNumber: 'S1' });
  const { body } = await api('POST', '/api/print', '~HQSN', 'text/plain');
  assert.equal(body.response, '\x02SERIAL NUMBER\r\nS1\x03');
  assert.equal((await api('POST', '/api/print', '^XA^FDA^FS^XZ', 'text/plain')).body.response, '');
});
