// End-to-end tests: run the real server against a fake Labelary service.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { PNG } = require('pngjs');

const RENDER_MS = 400;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A white 10x10 image with some black pixels
function testImage(blackPixels, width = 10) {
  const png = new PNG({ width, height: 10 });
  png.data.fill(255);
  for (let i = 0; i < blackPixels; i++) png.data.fill(0, i * 4, i * 4 + 3);
  return PNG.sync.write(png);
}

let labelary, server, base, tcpPort, configDir, labelDir;

const listen = (srv) => new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));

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
    body: body === undefined || typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body),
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
    let zpl = '';
    req.on('data', (data) => (zpl += data));
    req.on('end', () =>
      setTimeout(() => {
        if (zpl.includes('broken')) res.statusCode = 400;
        res.end(testImage(zpl.includes('spot') ? 1 : 0));
      }, RENDER_MS)
    );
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
      PASSWORD: '',
      LABELARY_URL: `http://127.0.0.1:${labelaryPort}`,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 50; i++) {
    if (
      await fetch(base + '/api/config').then(
        () => true,
        () => false
      )
    )
      break;
    await wait(100);
  }
  // Something else on this computer can take the port after freePort() has closed it, such as a test of another file
  let started;
  for (let tries = 0; tries < 5 && started?.status !== 200; tries++) {
    if (tries) tcpPort = await freePort();
    await api('POST', '/api/config', { port: String(tcpPort), host: '127.0.0.1' });
    started = await api('POST', '/api/tcp/start');
  }
  assert.equal(started.status, 200, JSON.stringify(started.body));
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

test('a client that asks for HTTP/2 gets an answer over HTTP/1.1', async () => {
  const { hostname, port } = new URL(base);
  const upgrade = 'Connection: Upgrade, HTTP2-Settings\r\nUpgrade: h2c\r\nHTTP2-Settings: AAEAAEAA\r\n';
  const ask = async (head, body = '') => {
    const sock = net.connect(port, hostname);
    sock.write(`${head} HTTP/1.1\r\nHost: x\r\n`);
    await wait(20); // in several packets
    sock.write(`${upgrade}Content-Type: text/plain\r\nContent-Length: ${body.length}\r\n\r\n${body.slice(0, 2)}`);
    await wait(20);
    sock.write(`${body.slice(2)}GET /api/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    let answer = '';
    for await (const data of sock) answer += data;
    return answer;
  };
  assert.match(await ask('POST /api/print', '~HI'), /^HTTP\/1\.1 200 OK[^]*ZPL-EMULATOR[^]*HTTP\/1\.1 200 OK/);
  // Longer than Socket.IO waits before it closes a connection that asks for something else
  assert.match(await ask('GET /api/labels/wait?timeout=1200'), /^HTTP\/1\.1 408 [^]*HTTP\/1\.1 200 OK/);

  // What Socket.IO does not take is closed, also if its path starts like that of Socket.IO
  const webSocket = 'Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n';
  for (const path of ['/other', '/socket.io', '/socket.iox', '/socket.io?EIO=4']) {
    const sock = net.connect(port, hostname, () => sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n${webSocket}`));
    sock.on('error', () => {});
    await new Promise((resolve) => sock.once('close', resolve));
  }
});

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

test('a binary image keeps its bytes', async () => {
  const zpl = Buffer.from('^XA^FO9,9^GFB,3,3,1,\xff~\x80^FS^XZ', 'latin1');
  assert.equal((await api('POST', '/api/print', zpl, 'text/plain')).status, 200);
  assert.equal((await printed()).at(-1), '^XA^FO9,9^GFA,3,3,1,FF7E80^FS^XZ');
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

test('ZPL is printed as it is over HTTP too, unless its escapes are asked for', async () => {
  const zpl = '^XA^FDRack\\north\\top\\red\\bin^FS\n^FH^FD_5Cn^FS^XZ';
  const sock = await connect();
  sock.write(zpl);
  await api('GET', '/api/labels/wait');
  sock.destroy();
  await api('POST', '/api/print', zpl, 'text/plain');
  const [http, tcp] = (await api('GET', '/api/labels')).body;
  for (const key of ['zpl', 'fields', 'image']) assert.deepEqual(http[key], tcp[key]);
  assert.deepEqual(
    http.fields.map(({ data }) => data),
    ['Rack\\north\\top\\red\\bin', '\\n']
  );

  await api('POST', '/api/print?escapes=true', '^XA\\r\\n^FDA\\tB\\b^FS^XZ', 'text/plain');
  assert.equal((await printed()).at(-1), '^XA\r\n^FDA\tB\b^FS^XZ');
});

test('printing without a text body is a client error', async () => {
  assert.equal((await api('POST', '/api/print', 'a=1', 'application/x-www-form-urlencoded')).status, 400);
});

test('a fault holds labels until it is cleared through the API', async () => {
  const zpl = '^XA^FDheld^FS^XZ';
  await api('POST', '/api/config', { zplPaperOut: true });
  const held = { waiting: 1, heldBy: ['zplPaperOut'], reason: 'paper out' };
  assert.deepEqual((await api('POST', '/api/print', zpl, 'text/plain')).body, { success: true, response: '', ...held });
  assert.deepEqual((await api('GET', '/api/status')).body, { ...held, printing: false });
  assert.deepEqual(Object.values((await api('GET', '/api/printers')).body.printStatuses), [held]);
  assert.deepEqual(await printed(), []);

  await api('POST', '/api/config', { zplPaperOut: false });
  await wait(2 * RENDER_MS);
  assert.deepEqual((await api('GET', '/api/status')).body, {
    waiting: 0,
    heldBy: [],
    reason: '',
    printing: false,
  });
  assert.deepEqual(await printed(), [zpl]);
});

test('a printer that is full refuses labels, and still answers', async (t) => {
  assert.equal((await api('POST', '/api/config', { maxWaitingLabels: 'many' })).status, 400);
  await api('POST', '/api/config', { zplPaperOut: true, maxWaitingLabels: 1 });
  t.after(async () => {
    await api('POST', '/api/print', '~JA', 'text/plain');
    await api('POST', '/api/config', { zplPaperOut: false, maxWaitingLabels: 100000 });
  });
  const zpl = '^XA^FDone^FS^XZ';
  assert.equal((await api('POST', '/api/print', zpl, 'text/plain')).status, 200);
  const { status, body } = await api('POST', '/api/print', `~HI${zpl}${zpl}`, 'text/plain');
  assert.equal(status, 507);
  assert.match(body.response, /ZPL-EMULATOR/);
  assert.deepEqual(
    { ...body, response: '' },
    {
      error: 'The printer is full, and has refused 2 labels',
      refused: 2,
      response: '',
      waiting: 1,
      heldBy: ['zplPaperOut'],
      reason: 'paper out',
      full: true,
    }
  );
  assert.equal((await api('GET', '/api/status')).body.full, true);
  const { body: timedOut } = await api('GET', '/api/labels/wait?timeout=0');
  assert.match(timedOut.renderErrors[0], /the printer is full: 1 of at most 1 labels wait/);
});

test('a printer runs out of labels, and prints on with a new roll', async (t) => {
  t.after(() => api('POST', '/api/roll', { labels: null }));
  const zpl = '^XA^FDroll^FS^PQ3^XZ';
  const { body: filled } = await api('POST', '/api/roll', { labels: 2 });
  assert.deepEqual(filled, { success: true, waiting: 0, heldBy: [], reason: '', labelsLeft: 2 });
  const { body: held } = await api('POST', '/api/print', zpl, 'text/plain');
  assert.deepEqual([held.waiting, held.reason, held.labelsLeft], [1, 'paper out', 0]);
  // Settings that are saved later do not add paper
  const { body: saved } = await api('POST', '/api/config', { labelsLeft: 99, rollSize: 99 });
  assert.deepEqual([saved.configs.labelsLeft, saved.configs.rollSize], [0, 2]);
  for (const left of ['x', -1, 3]) assert.equal((await api('POST', '/api/roll', { labels: 2, left })).status, 400);
  for (const labels of ['x', -1, 1.5]) assert.equal((await api('POST', '/api/roll', { labels })).status, 400);
  await api('POST', '/api/roll'); // the same size again
  await api('GET', '/api/labels/wait?count=3&timeout=5000');
  assert.equal((await api('GET', '/api/status')).body.labelsLeft, 1);
  assert.equal((await api('POST', '/api/roll', { labels: 9, left: 4 })).body.labelsLeft, 4); // a used one
  assert.equal((await api('POST', '/api/roll')).body.labelsLeft, 9);
  await api('POST', '/api/roll', { labels: null });
  for (const body of [{ left: 20 }, { left: 'x' }, { labels: null, left: 20 }, { left: 0 }]) {
    const { status, body: answer } = await api('POST', '/api/roll', body);
    assert.deepEqual([status, answer.error], [400, 'left needs a roll: send how many labels it has, too']);
  }
  assert.equal((await api('POST', '/api/roll', { labels: null, left: null })).status, 200); // as in the settings
  const endless = await api('POST', '/api/roll');
  assert.deepEqual([endless.status, endless.body.labelsLeft], [200, undefined]);
});

test('labels wait for a hand and for an applicator', async (t) => {
  await api('POST', '/api/config', { labelSensor: true });
  t.after(async () => {
    await api('POST', '/api/print', '~JA^XA^MMT^XZ', 'text/plain');
    await api('POST', '/api/config', { labelSensor: false });
  });
  await api('POST', '/api/print', '^XA^MMP^FDpeel^FS^PQ2^XZ', 'text/plain');
  const { body: status } = await api('GET', '/api/status');
  assert.deepEqual([status.waiting, status.reason], [1, 'label not taken']);
  assert.equal(status.presented, (await api('GET', '/api/labels')).body[0].id);
  assert.equal((await api('POST', '/api/label-taken', { labelId: 'other' })).status, 409);
  assert.equal((await api('POST', '/api/label-taken', { labelId: status.presented })).status, 200);
  assert.equal((await api('POST', '/api/start-print')).status, 409);
  await api('GET', '/api/labels/wait?text=peel&count=2&timeout=5000');
  await api('POST', '/api/print', '~JA^XA^MMA^FDapply^FS^XZ', 'text/plain');
  assert.equal((await api('GET', '/api/status')).body.reason, 'label not taken'); // the one before it
  assert.equal((await api('POST', '/api/label-taken')).status, 200);
  assert.equal((await api('GET', '/api/status')).body.reason, 'no start signal');
  assert.equal((await api('POST', '/api/start-print')).status, 200);
  await api('GET', '/api/labels/wait?text=apply&timeout=5000');
});

test('a start signal that is sent twice does not start the label after it, also in a replay', async (t) => {
  t.after(() => api('POST', '/api/config', { labelSensor: false, simulateSpeed: false, height: 1 }));
  t.after(() => api('DELETE', '/api/recording'));
  await api('POST', '/api/config', { labelSensor: true, simulateSpeed: true, height: 1 });
  await api('DELETE', '/api/labels');
  await api('POST', '/api/recording', { data: true });
  const sock = await connect(); // the same over TCP
  sock.write('^XA^MMA^PR1^XZ^XA^FDONE^FS^XZ~HS');
  await once(sock, 'data');
  assert.equal((await api('POST', '/api/start-print')).status, 200); // it is fed for a second
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await api('POST', '/api/start-print')).status, 409);
  assert.equal((await api('GET', '/api/labels/wait?text=ONE&timeout=5000')).status, 200);
  await api('POST', '/api/print', '^XA^MMA^FDTWO^FS^XZ', 'text/plain');
  assert.equal((await api('GET', '/api/labels/wait?text=TWO&timeout=300')).status, 408);
  assert.deepEqual((await api('GET', '/api/status')).body.heldBy, ['noStartSignal']);
  assert.equal((await api('POST', '/api/start-print')).status, 200);
  assert.equal((await api('GET', '/api/labels/wait?text=TWO&timeout=5000')).status, 200);
  assert.equal((await api('GET', '/api/labels')).body.length, 2);
  sock.destroy();

  const { body: recording } = await api('GET', '/api/recording');
  const { body: result } = await api('POST', '/api/replay?ignore=image', recording); // the replay does not use Labelary
  assert.deepEqual([result.match, result.mismatch], [true, null]);
});

test('a label that is refused does not start the one that waits for a start signal', async (t) => {
  t.after(async () => {
    await api('POST', '/api/print', '~JA^XA^MMT^XZ', 'text/plain');
    await api('POST', '/api/config', { labelSensor: false, maxWaitingLabels: 100000 });
  });
  await api('POST', '/api/config', { labelSensor: true, maxWaitingLabels: 1 });
  await api('DELETE', '/api/labels');
  await api('POST', '/api/print', '^XA^MMA^FO9,9^FDONE^FS^XZ', 'text/plain');
  const { status, body } = await api('POST', '/api/print', '^XA^MMT^FO9,9^FDTWO^FS^XZ', 'text/plain');
  assert.deepEqual([status, body.refused, body.waiting, body.heldBy], [507, 1, 1, ['noStartSignal']]);
  assert.equal((await api('GET', '/api/labels/wait?timeout=300')).status, 408);
  assert.equal((await api('POST', '/api/start-print')).status, 200);
  await api('GET', '/api/labels/wait?text=ONE&timeout=5000');
  assert.equal((await api('POST', '/api/start-print')).status, 409);
  assert.equal((await api('GET', '/api/labels')).body.length, 1);
});

test('the status tells that a copy is on its way out, also after ~JA, and a recording can start then', async (t) => {
  t.after(() => api('POST', '/api/config', { labelSensor: false, simulateSpeed: false, height: 1 }));
  t.after(() => api('DELETE', '/api/recording'));
  await api('POST', '/api/config', { labelSensor: true, simulateSpeed: true, height: 1 });
  await api('DELETE', '/api/labels');
  await api('POST', '/api/print', '^XA^MMA^PR2^FO9,9^FDactive^FS^XZ', 'text/plain');
  const status = async () => {
    const { waiting, printing } = (await api('GET', '/api/status')).body;
    return [waiting, printing];
  };
  assert.deepEqual(await status(), [1, false]);
  assert.equal((await api('POST', '/api/start-print')).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await api('POST', '/api/recording', { data: true });
  assert.deepEqual(await status(), [1, true]);
  await api('POST', '/api/print', '~JA', 'text/plain');
  assert.deepEqual(await status(), [0, true]);
  assert.equal((await api('GET', '/api/labels/wait?text=active&timeout=5000')).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(await status(), [0, false]);
  const { body: recording } = await api('GET', '/api/recording');
  assert.equal(recording.events.filter(({ type }) => type === 'printed').length, 1);
  const { body: result } = await api('POST', '/api/replay?ignore=image', recording);
  assert.deepEqual([result.match, result.mismatch], [true, null]);
});

test('a scenario opens the printer after three labels', async (t) => {
  t.after(() => api('POST', '/api/config', { zplHeadOpen: false }));
  assert.equal((await api('DELETE', '/api/labels')).status, 200);
  const steps = [
    { printed: 3, set: { zplHeadOpen: true } },
    { after: 60000, set: { zplHeadOpen: false } },
  ];
  assert.equal((await api('POST', '/api/scenario', { version: 1, steps: [{}] })).status, 400);
  const { body: started } = await api('POST', '/api/scenario', { version: 1, steps });
  assert.deepEqual(started, { state: 'running', steps: steps.map((step) => ({ ...step, doneAt: null })) });
  const { body: held } = await api('POST', '/api/print', '^XA^FDfive^FS^PQ5^XZ', 'text/plain');
  assert.deepEqual([held.waiting, held.reason], [2, 'head open']);
  assert.ok((await api('GET', '/api/scenario')).body.steps[0].doneAt);
  assert.equal((await api('DELETE', '/api/scenario')).body.state, 'cancelled');
});

test('labels take time with simulated speed', async (t) => {
  t.after(() => api('POST', '/api/config', { simulateSpeed: false, height: '6' }));
  await api('POST', '/api/config', { simulateSpeed: true, height: '1' });
  const { body: sent } = await api('POST', '/api/print', '^XA^PR5^FDslow^FS^PQ2^XZ', 'text/plain');
  assert.equal(sent.waiting, 2);
  const { body: labels } = await api('GET', '/api/labels/wait?text=slow&count=2&timeout=5000');
  const [second, first] = labels.map(({ queuedAt, startedAt, timestamp }) =>
    [queuedAt, startedAt, timestamp].map((time) => new Date(time).getTime())
  );
  assert.ok(first[2] - first[1] >= 195 && second[2] - second[1] >= 195, JSON.stringify({ first, second }));
  assert.ok(second[1] >= first[2] && second[0] === first[0], JSON.stringify({ first, second }));
  assert.ok([first, second].every(([queued, started, finished]) => queued <= started && started <= finished));
});

test('a profile changes its settings, and those that are given count more', async (t) => {
  t.after(() => api('POST', '/api/config', { profile: 'generic' }));
  const { body: profiles } = await api('GET', '/api/profiles');
  assert.ok(profiles.some(({ id }) => id === 'silent-status'));
  assert.equal((await api('POST', '/api/config', { profile: 'none' })).status, 400);
  const { body } = await api('POST', '/api/config', { profile: 'generic-300dpi', model: 'MINE' });
  const { profile, density, model } = body.configs;
  assert.deepEqual([profile, density, model], ['generic-300dpi', '12', 'MINE']);
  const { body: later } = await api('POST', '/api/config', { density: '8' });
  assert.deepEqual([later.configs.profile, later.configs.density], ['generic-300dpi', '8']);
});

test('connection faults are checked, and only affect TCP clients', async (t) => {
  const off = { tcpDelay: 0, tcpNoReply: false, tcpDropAfter: 0 };
  t.after(() => api('POST', '/api/config', off));
  for (const value of ['', 'abc', -1, 1.5, true, null, 1e9]) {
    for (const key of ['tcpDelay', 'tcpDropAfter']) {
      const { status, body } = await api('POST', '/api/config', { width: '9', [key]: value });
      assert.equal(status, 400);
      assert.match(body.error, new RegExp(`^${key} must be a whole number between 0 and `));
    }
  }
  const { body: before } = await api('GET', '/api/config');
  assert.equal(before.width, '4'); // nothing of a refused change is saved
  assert.deepEqual([before.tcpDelay, before.tcpNoReply, before.tcpDropAfter], Object.values(off));

  const { configs } = (await api('POST', '/api/config', { tcpDelay: '60000', tcpDropAfter: 20 })).body;
  assert.deepEqual([configs.tcpDelay, configs.tcpDropAfter], [60000, 20]);
  assert.match((await api('POST', '/api/print', '~HI^XA^FDhttp^FS^XZ', 'text/plain')).body.response, /ZPL-EMULATOR/);
  assert.deepEqual(await printed(), ['^XA^FDhttp^FS^XZ']);

  const sock = await connect();
  const error = new Promise((resolve) => sock.once('error', resolve));
  sock.write('^XA^FDtoo long for this^FS^XZ');
  assert.equal((await error).code, 'ECONNRESET');
  await api('POST', '/api/config', off);
  const { body } = await api('GET', '/api/labels/wait?count=2&timeout=0');
  assert.deepEqual(body.renderErrors, ['A label without ^XZ at its end is not printed']);
});

test('a body that is not sent as JSON is refused, and no body is none', async (t) => {
  const send = async (url, body, type) => {
    const headers = type ? { 'Content-Type': type } : {};
    const res = await fetch(base + url, { method: 'POST', headers, body });
    return { status: res.status, body: await res.json() };
  };
  const body = Buffer.from('{"zplPaperOut":true}'); // fetch adds no type for it
  for (const url of [
    ...['config', 'roll', 'label-taken', 'scenario', 'diagnostics', 'recording', 'draw'].map((name) => `/api/${name}`),
    ...['/api/printers/printer-1/config', '/api/printers', '/api/replay', '/api/render-preview', '/api/login'],
  ]) {
    for (const type of [undefined, 'application/x-www-form-urlencoded', 'text/plain']) {
      const refused = await send(url, body, type);
      assert.equal(refused.status, 400, `${url} ${type}`);
      assert.match(refused.body.error, /Content-Type: application\/json/);
    }
  }
  const chunked = await fetch(`${base}/api/config`, {
    method: 'POST',
    body: new Blob([body]).stream(),
    duplex: 'half',
  });
  assert.equal(chunked.status, 400);
  assert.equal((await api('GET', '/api/config')).body.zplPaperOut, false);
  assert.equal((await api('GET', '/api/printers')).body.printers.length, 1);

  for (const type of [undefined, 'application/x-www-form-urlencoded', 'application/json']) {
    for (const url of ['/api/roll', '/api/config', '/api/diagnostics', '/api/recording', '/api/tcp/start']) {
      assert.equal((await send(url, undefined, type)).status, 200, `${url} ${type}`);
    }
  }
  t.after(() => api('DELETE', '/api/recording'));
  const { status } = await send('/api/config', '{"zplPaperOut":false}', 'application/json; charset=utf-8');
  assert.equal(status, 200);
});

test('the print API returns what the printer answers', async () => {
  await api('POST', '/api/config', { serialNumber: 'S1' });
  const { body } = await api('POST', '/api/print', '~HQSN', 'text/plain');
  assert.equal(body.response, '\x02SERIAL NUMBER\r\nS1\x03');
  assert.equal((await api('POST', '/api/print', '^XA^FDA^FS^XZ', 'text/plain')).body.response, '');
});

test('an unknown API path is answered with 404', async () => {
  const { status, body } = await api('GET', '/api/nothing');
  assert.deepEqual([status, body.error], [404, 'There is no GET /api/nothing']);
});

test('the designer preview renders without printing', async () => {
  const preview = (body) => api('POST', '/api/render-preview', body);
  const { status, body } = await preview({ zpl: '^XA^FDspot^FS^XZ', width: '2' });
  assert.deepEqual([status, body.image], [200, `data:image/png;base64,${testImage(1).toString('base64')}`]);
  assert.equal((await preview({ zpl: '^XA^FDbroken^FS^XZ' })).status, 422);
  assert.equal((await preview({})).status, 400);
  const tooLarge = await preview({ zpl: '^XA^FDspot^FS^XZ', width: 100, height: 150 });
  assert.deepEqual([tooLarge.status, /^width must be/.test(tooLarge.body.error)], [400, true]);
  assert.deepEqual(await printed(), []);
});

const print = (zpl) => api('POST', '/api/print', zpl, 'text/plain');

test('the designer draws fields without printing them', async () => {
  const place = (body) => api('POST', '/api/place', { width: 400, height: 300, ...body });
  const open = '^XA^FO20,20^A0N,30^FDHello^FS^FT^A0N,30^FDWorld^FS^XZ';
  assert.equal((await place({ zpl: open })).body.zpl, open.replace('^FT', '^FT83,43'));
  assert.equal((await place({ zpl: open, width: 0 })).status, 400);
  assert.equal((await place({})).status, 400);
  const draw = (body) => api('POST', '/api/draw', body);
  const size = { width: 812, height: 1218 };
  const { body } = await draw({ zpl: ['^XA^FO20,30^GB80,8,8^FS^XZ', '^XA^FO9,9^FD^FS^XZ'], ...size });
  const bits = Buffer.alloc(80, 0xff).toString('base64');
  assert.deepEqual(body.pieces, [{ x: 20, y: 30, width: 80, height: 8, bits }, null]);
  assert.deepEqual(await printed(), []);
  for (const wrong of [{ zpl: '^XA^XZ', ...size }, { zpl: [1], ...size }, { zpl: [], width: 0, height: 9 }, {}]) {
    assert.equal((await draw(wrong)).status, 400);
  }
});

test('waiting ends as soon as enough labels match', async () => {
  const waiting = api('GET', '/api/labels/wait?count=2&text=Order');
  await print('^XA^FO1,1^FDOther^FS^XZ^XA^FO1,1^FDOrder 1^FS^XZ^XA^FO1,1^BCN^FD42^FS^FO1,1^FDOrder 2^FS^XZ');
  const { status, body } = await waiting;
  assert.equal(status, 200);
  assert.deepEqual(
    body.map((label) => label.fields.at(-1).data),
    ['Order 2', 'Order 1']
  );
  const find = async (query) => (await api('GET', `/api/labels?${query}`)).body.length;
  assert.deepEqual(
    [await find('barcode=42'), await find('barcode=4'), await find('text=42'), await find('barcode=42&text=Order%201')],
    [1, 0, 0, 0]
  );
  const start = Date.now();
  assert.equal((await api('GET', '/api/labels/wait?barcode=42')).body.length, 1); // already printed
  assert.ok(Date.now() - start < 200);
});

test('waiting in vain tells why', async () => {
  await print('^XA^FDbroken^FS^XZ');
  await api('POST', '/api/config', { zplPaperOut: true });
  await print('^XA^FDA^FS^XZ');
  const { status, body } = await api('GET', '/api/labels/wait?timeout=50');
  await print('~JA');
  await api('POST', '/api/config', { zplPaperOut: false });
  assert.equal(status, 408);
  assert.match(body.renderErrors[0], /400/);
  assert.deepEqual([body.found, body.printed, body.waiting, body.reason], [0, 0, 1, 'paper out']);
  for (const query of ['count=0', 'count=x', 'count=51', 'timeout=-1', 'timeout=']) {
    assert.equal((await api('GET', `/api/labels/wait?${query}`)).status, 400, query);
  }
});

test('waiting ends when the printer is removed', async () => {
  const { id } = (await api('POST', '/api/printers', {})).body.printer;
  const waiting = api('GET', `/api/printers/${id}/labels/wait`);
  await wait(50);
  await api('DELETE', `/api/printers/${id}`);
  assert.equal((await waiting).status, 404);
  assert.equal((await api('GET', `/api/printers/${id}/labels/wait`)).status, 404);
  assert.equal((await api('GET', `/api/printers/${id}/labels`)).status, 404);
  assert.equal((await api('DELETE', `/api/printers/${id}/labels`)).status, 404);
});

test('a label is compared with a reference image', async () => {
  assert.equal((await api('GET', '/api/labels/latest/image.png')).status, 404);
  await print('^XA^FDspot^FS^XZ');
  const image = Buffer.from(await (await fetch(base + '/api/labels/latest/image.png')).arrayBuffer());
  assert.deepEqual(image, testImage(1));

  const [{ id }] = (await api('GET', '/api/labels')).body;
  const compare = async (reference, query = '', label = id) => {
    const res = await fetch(`${base}/api/labels/${label}/compare${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: reference,
    });
    return { status: res.status, ...(await res.json()) };
  };
  const same = await compare(image, '', 'latest');
  assert.deepEqual([same.match, same.differentPixels, same.diff], [true, 0, null]);
  const other = await compare(testImage(3));
  assert.deepEqual([other.match, other.differentPixels, other.differentPercent], [false, 2, 2]);
  const diff = PNG.sync.read(Buffer.from(other.diff.split(',')[1], 'base64'));
  assert.deepEqual([...diff.data.subarray(4, 8)], [255, 0, 0, 255]);
  assert.equal((await compare(testImage(3), '?tolerance=2')).match, true);
  assert.equal((await compare(testImage(3), '?tolerance=1.99')).match, false);
  const { diff: otherDiff, ...rest } = other;
  assert.match(otherDiff, /^data:image\/png;base64,/);
  assert.deepEqual(rest, {
    status: 200,
    match: false,
    size: '10x10',
    expectedSize: '10x10',
    differentPixels: 2,
    differentPercent: 2,
  });
  assert.deepEqual(await compare(testImage(1, 20), '?tolerance=100'), {
    status: 200,
    match: false,
    size: '10x10',
    expectedSize: '20x10',
    differentPixels: null,
    differentPercent: null,
    diff: null,
  });

  const clear = PNG.sync.read(image);
  clear.data.fill(0, 4); // black, but transparent, so it looks like the white of the label
  assert.equal((await compare(PNG.sync.write(clear))).differentPixels, 0);

  const notPng = { status: 400, error: 'The reference is not a PNG file' };
  assert.deepEqual(await compare(Buffer.from('not a png')), notPng);
  assert.equal((await compare(image.subarray(0, 40))).status, 400);
  const wrongTolerance = { status: 400, error: 'tolerance must be a percentage between 0 and 100' };
  for (const tolerance of ['x', '-1', '100.1']) {
    assert.deepEqual(await compare(image, `?tolerance=${tolerance}`), wrongTolerance);
  }
  assert.equal((await compare(image, '', 'none')).status, 404);
});

test('the barcodes of a label are read from its image, not from its ZPL', async () => {
  await print('^XA^FO1,1^BCN,50^FDPACK-42^FS^FO1,1^B1N,N,50^FD123^FS^XZ'); // the image has no barcodes
  const [{ id }] = (await api('GET', '/api/labels?barcode=PACK-42')).body;
  const { body } = await api('GET', `/api/labels/${id}/scan`);
  assert.deepEqual(body, {
    barcodes: [],
    unread: [
      { type: 'code128', data: 'PACK-42', reason: 'unreadable' },
      { type: 'code11', data: '123', reason: 'unsupported' },
    ],
  });
  assert.deepEqual((await api('GET', '/api/labels/latest/scan')).body, body);
  assert.equal((await api('GET', '/api/labels/none/scan')).status, 404);
});

test('a single label can be removed', async () => {
  await print('^XA^FDone^FS^XZ^XA^FDtwo^FS^XZ');
  const [{ id }] = (await api('GET', '/api/labels')).body;
  assert.equal((await api('DELETE', `/api/labels/${id}`)).status, 200);
  assert.equal((await api('DELETE', `/api/labels/${id}`)).status, 404);
  assert.deepEqual(await printed(), ['^XA^FDone^FS^XZ']);
});

test('ZPL can be checked without printing it', async () => {
  const check = async (zpl) => api('POST', '/api/check', zpl, 'text/plain');
  const zpl = '^XA\\n^FO50,50^QQ^FDx^FS\n^XZ';
  assert.equal((await check(zpl)).body.problems.length, 2); // the text \\n too
  const { status, body } = await api('POST', '/api/check?escapes=true', zpl, 'text/plain');
  assert.equal(status, 200);
  assert.deepEqual(
    body.problems.map(({ command, line, start, end }) => [command, line, zpl.slice(start, end)]),
    [['^QQ', 1, '^QQ']]
  );
  assert.deepEqual((await check('^XA^FO9,9^FDx^FS^XZ')).body, { problems: [], skipped: [] });
  const template = '^XA\n^FO50,50^BCN,80^FD{{code}}^FS^XZ';
  const { problems, skipped } = (await check(template)).body;
  assert.deepEqual(
    [problems, skipped.map((part) => [part.check, part.reason, part.command, part.line])],
    [[], [['scan', 'placeholder', '^BC', 2]]]
  );
  assert.equal((await check(' ')).status, 400);
  assert.deepEqual(await printed(), []);
});

test('the commands of ZPL are listed, and the files that a printer has stored', async () => {
  const { body: commands } = await api('GET', '/api/commands');
  const find = (name) => commands.find((command) => command.name === name);
  assert.deepEqual(find('^LH'), {
    name: '^LH',
    label: 'Origin of the label',
    parameters: [
      { name: 'x position', expected: 'a number from 0 to 32000' },
      { name: 'y position', expected: 'a number from 0 to 32000' },
    ],
  });
  assert.equal(find('~HS').label, 'Return the status');

  await api('POST', '/api/print', '~DGR:DOT.GRF,1,1,80', 'text/plain');
  const { body: files } = await api('GET', '/api/files');
  assert.deepEqual(
    files.find(({ name }) => name === 'R:DOT.GRF'),
    { name: 'R:DOT.GRF', size: 1 }
  );
});

test('a printer that is on moves to its new port', async () => {
  const before = tcpPort;
  tcpPort = await freePort();
  assert.equal((await api('POST', '/api/config', { port: String(tcpPort) })).status, 200);
  (await connect()).destroy();
  await assert.rejects(
    new Promise((resolve, reject) => net.connect(before, '127.0.0.1').on('connect', resolve).on('error', reject)),
    /ECONNREFUSED/
  );
});

test('a printer that cannot move to another address stays where it is', async (t) => {
  const busy = net.createServer();
  const port = String(await listen(busy));
  t.after(() => busy.close());
  const before = (await api('GET', '/api/config')).body;
  const saved = () => JSON.parse(fs.readFileSync(path.join(configDir, 'config.json'), 'utf8')).printers[0];

  for (const address of [{ port }, { host: '192.0.2.1' }]) {
    const { status, body } = await api('POST', '/api/config', { ...address, name: 'Moved' });
    assert.equal(status, 409);
    assert.match(body.error, /EADDRINUSE|EADDRNOTAVAIL/);
    assert.deepEqual((await api('GET', '/api/config')).body, before);
    assert.deepEqual(saved(), before);
    const { tcpStatuses } = (await api('GET', '/api/printers')).body;
    assert.deepEqual(tcpStatuses[before.id], { running: true, host: before.host, port: before.port });
    const sock = await connect();
    sock.write('^XA^FDstill here^FS^XZ~HS');
    await once(sock, 'data');
    assert.match(sock.received, /^\x02030,/);
    sock.destroy();
  }
  assert.equal((await api('GET', '/api/labels/wait?count=2&text=still')).status, 200);

  // While it is off, the address is only checked when it starts
  await api('POST', '/api/tcp/stop');
  assert.equal((await api('POST', '/api/config', { port })).status, 200);
  assert.equal((await api('POST', '/api/tcp/start')).status, 409);
  await api('POST', '/api/config', { port: before.port });
  assert.equal((await api('POST', '/api/tcp/start')).status, 200);
});

test('what happened can be read, recorded and replayed', async () => {
  await api('DELETE', '/api/diagnostics');
  await api('POST', '/api/recording', { data: true });
  await api('POST', '/api/print', '~HI', 'text/plain');
  const { body } = await api('GET', '/api/diagnostics');
  const reply = body.events.find(({ type }) => type === 'reply');
  assert.equal(reply.result, 'returned');
  assert.equal(reply.data, undefined);
  assert.ok(new Date(body.started) <= new Date(body.events[0].time));
  assert.equal((await api('GET', `/api/diagnostics?after=${reply.seq}`)).body.events.length, 0);
  assert.equal((await api('GET', '/api/diagnostics?after=x')).status, 400);
  assert.equal((await api('POST', '/api/diagnostics', { data: true })).body.data, true);
  await api('POST', '/api/print', '~HQSN', 'text/plain');
  assert.match(JSON.stringify((await api('GET', '/api/diagnostics')).body.events), /SERIAL NUMBER/);
  await api('POST', '/api/diagnostics', { data: false });

  const recording = (await api('GET', '/api/recording')).body;
  await api('DELETE', '/api/recording');
  assert.equal((await api('GET', '/api/recording')).status, 404);
  const replayed = await api('POST', '/api/replay?ignore=image,status', recording);
  assert.deepEqual(replayed, { status: 200, body: { match: true, mismatch: null, events: 2 } });
  assert.equal((await api('POST', '/api/replay?ignore=x', recording)).status, 400);
  assert.equal((await api('POST', '/api/replay', { version: 1 })).status, 400);
});

test('a client may give up while it waits for a label', async () => {
  await assert.rejects(fetch(`${base}/api/labels/wait?text=never`, { signal: AbortSignal.timeout(100) }), /timeout/);
  assert.equal((await api('GET', '/api/labels')).status, 200);
});

test('values that would be ignored are refused', async () => {
  for (const [method, url, body, type] of [
    ['POST', '/print?escapes=TRUE', '^XA^XZ', 'text/plain'],
    ['POST', '/check?escapes=1', '^XA^XZ', 'text/plain'],
    ['POST', '/diagnostics', { data: 'yes' }],
    ['POST', '/recording', { data: 1 }],
  ]) {
    const answer = await api(method, `/api${url}`, body, type);
    assert.equal(answer.status, 400, url);
    assert.match(answer.body.error, /^(?:escapes|data) must be true or false, not /, url);
  }
  for (const url of ['/labels?text=A&text=B', '/labels/wait?barcode=A&barcode=B&timeout=1']) {
    const answer = await api('GET', `/api${url}`);
    assert.equal(answer.status, 400, url);
    assert.match(answer.body.error, /^(?:text|barcode) must be given once$/, url);
  }
  assert.equal((await api('POST', '/api/print?escapes=false', '^XA^XZ', 'text/plain')).status, 200);
  // As text, like in the settings
  assert.equal((await api('POST', '/api/diagnostics', { data: 'true' })).body.data, true);
  assert.equal((await api('POST', '/api/diagnostics', { data: 'false' })).body.data, false);
});

test('names that a request does not know are refused', async () => {
  const requests = [
    ['GET', '/labels?txt=B'],
    ['GET', '/labels/wait?txt=B&timeout=100'],
    ['GET', '/diagnostics?since=1'],
    ['POST', '/roll', { label: 2 }],
    ['POST', '/label-taken', { label: 'x' }],
    ['POST', '/diagnostics', { date: true }],
    ['POST', '/recording', { redacted: false }],
    ['POST', '/replay?ignored=image', {}],
    ['POST', '/printers', { title: 'x' }],
  ];
  for (const [method, url, body] of requests) {
    const answer = await api(method, `/api${url}`, body);
    assert.equal(answer.status, 400, url);
    assert.match(answer.body.error, /^There is no ".*" here, only /, url);
  }
  assert.equal((await api('POST', '/api/print?escape=true', '^XA^XZ', 'text/plain')).status, 400);
  assert.equal((await api('GET', '/api/labels?text=B')).status, 200);
});
