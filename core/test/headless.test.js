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

async function start(t, folder, variables) {
  const port = await freePort();
  const env = { ...process.env, HOST: '127.0.0.1', PORT: port, CONFIG_DIR: path.join(folder, 'config'), ...variables };
  const server = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => server.kill('SIGKILL'));
  let output = '';
  server.stdout.on('data', (data) => (output += data));
  await once(server.stdout, 'data');

  const stop = async () => {
    server.kill('SIGTERM');
    const [code] = await once(server, 'exit');
    assert.equal(code, 0);
  };
  const kill = async () => {
    server.kill('SIGKILL');
    await once(server, 'exit');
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
  return { port, stop, kill, send, output: () => output };
}

async function until(isDone) {
  for (let i = 0; !isDone(); i++) {
    assert.ok(i < 200, 'It took too long');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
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

test('labels that wait are printed after a restart without the fault', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-headless-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const labels = path.join(folder, 'labels');
  const variables = { SAVE_LABELS: 'true', FILETYPE: '3', LABELS_PATH: labels };
  const waiting = path.join(folder, 'config', 'waiting-labels', 'printer-1.json');

  const first = await start(t, folder, { ...variables, ZPL_PAPER_OUT: 'true' });
  await first.send('^XA^FO9,9^SN001,1,Y^FS^PQ3^XZ~HI');
  await until(() => fs.existsSync(waiting));
  await first.kill(); // like a crash
  assert.equal(fs.existsSync(labels), false);

  const second = await start(t, folder, variables);
  await until(() => !fs.existsSync(waiting));
  assert.match(second.output(), /^Labels from before the restart: 3$/m);
  const texts = fs.readdirSync(labels).map((name) => fs.readFileSync(path.join(labels, name), 'utf8'));
  assert.deepEqual(
    texts.map((zpl) => /SN(\d+)/.exec(zpl)[1]),
    ['001', '002', '003']
  );
});

/** What the server writes until it ends, and its exit code. */
async function run(variables) {
  const server = spawn(process.execPath, [SERVER], { env: { ...process.env, HOST: '127.0.0.1', ...variables } });
  let output = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (data) => (output += data));
  const [code] = await once(server, 'close');
  return { code, output };
}

test('it ends when it is switched off, and when the port is in use', async (t) => {
  assert.deepEqual(await run({ IS_ON: 'false' }), { code: 0, output: 'Server is disabled (IS_ON=false)\n' });

  const other = net.createServer().listen(0, '127.0.0.1');
  t.after(() => other.close());
  await once(other, 'listening');
  const { code, output } = await run({ PORT: other.address().port });
  assert.equal(code, 1);
  assert.match(output, /^Server error: .*in use/);
});

test('it does not start with a setting that is not valid', async () => {
  const { code, output } = await run({ TCP_DELAY: '2s' });
  assert.equal(code, 1);
  assert.match(output, /TCP_DELAY must be a whole number between 0 and 60000, not "2s"/);
});

test('it writes what happens to labels', { skip: windows }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-headless-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const labels = path.join(folder, 'labels');
  fs.mkdirSync(labels);
  const server = await start(t, folder, { SAVE_LABELS: 'true', LABELS_PATH: labels });
  await server.send('^XA^FO9,9^GB50,50,3^FS^XZ~PP^XA^FO9,9^GB50,50,3^FS^XZ~HI');
  await server.send('~PS~HI');
  await until(() => fs.readdirSync(labels).length === 2);
  await server.stop();
  assert.equal(fs.readdirSync(labels).length, 2);
  for (const line of [
    /^CONNECTED: 127/m,
    /^COMMAND: ~PP/m,
    /^HELD: \d label/m,
    /^PRINTING RESUMED$/m,
    /^Label .* saved$/m,
  ])
    assert.match(server.output(), line);
});

test('it only writes that printing goes on after it has stopped', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-headless-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const server = await start(t, folder, {
    SAVE_LABELS: 'true',
    LABELS_PATH: path.join(folder, 'labels'),
    ROLL_SIZE: '9',
  });
  const saved = () => server.output().split(' saved').length - 1;
  await server.send('^XA^FO9,9^GB50,50,3^FS^PQ3^XZ~HI');
  await until(() => saved() === 3);
  assert.doesNotMatch(server.output(), /RESUMED/);
  await server.send('~PP^XA^FO9,9^GB50,50,3^FS^XZ~HI');
  await server.send('~PS~HI');
  await until(() => saved() === 4);
  assert.equal(server.output().split('RESUMED').length, 2);
});

const serialsIn = (folder) =>
  fs.readdirSync(folder).map((name) => /SN(\d+)/.exec(fs.readFileSync(path.join(folder, name), 'utf8'))[1]);

test('it prints a queue before it ends, or only one copy if printing takes time', { skip: windows }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-headless-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const labels = path.join(folder, 'labels');
  const variables = { SAVE_LABELS: 'true', LABELS_PATH: labels, HEIGHT: '2' };
  const slow = await start(t, folder, { ...variables, SIMULATE_SPEED: 'true' }); // half a second for each
  await slow.send('^XA^FO9,9^SN001,1,Y^FS^PQ20^XZ~HI');
  await until(() => fs.existsSync(labels) && fs.readdirSync(labels).length);
  const stopping = Date.now();
  await slow.stop();
  assert.ok(Date.now() - stopping < 3000);
  assert.ok(serialsIn(labels).length < 6);

  const fast = await start(t, folder, variables);
  await fast.stop();
  assert.deepEqual(
    serialsIn(labels),
    Array.from({ length: 20 }, (_, i) => String(i + 1).padStart(3, '0'))
  );
});

test('labels that have just arrived are not lost at the end', { skip: windows }, async (t) => {
  for (const variables of [{}, { TCP_DELAY: '5000' }, { SIMULATE_SPEED: 'true' }]) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-headless-'));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    const labels = path.join(folder, 'labels');
    const settings = { SAVE_LABELS: 'true', LABELS_PATH: labels, HEIGHT: '1' };
    const server = await start(t, folder, { ...settings, ...variables });
    const sock = net.connect(server.port, '127.0.0.1').on('error', () => {});
    // Without a silence, after which the printer would handle them, and one is not complete
    for (let i = 1; i <= 10; i++) {
      sock.write(`^XA^FO9,9^FDSN${String(i).padStart(3, '0')}^FS^XZ${i === 10 ? '^XA^FDSN999' : ''}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await server.stop();
    sock.destroy();
    const next = await start(t, folder, settings);
    await next.stop();
    assert.deepEqual(
      serialsIn(labels),
      Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(3, '0')),
      JSON.stringify(variables)
    );
  }
});

test('a restart does not add paper, but another roll does', { skip: windows }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-headless-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const labels = path.join(folder, 'labels');
  const variables = { SAVE_LABELS: 'true', LABELS_PATH: labels, ROLL_SIZE: '2' };
  const count = () => (fs.existsSync(labels) ? fs.readdirSync(labels).length : 0);
  /** Starts, prints, and tells how many labels came out until the end. */
  const print = async (settings, zpl = '~HI') => {
    const before = count();
    const server = await start(t, folder, { ...variables, ...settings });
    await server.send(zpl);
    await server.stop();
    return count() - before;
  };
  assert.equal(await print({}, '^XA^FO9,9^GB9,9,9^FS^PQ7^XZ~HI'), 2);
  assert.equal(await print({}), 0);
  assert.equal(await print({ ROLL_SIZE: '3' }), 3);
  assert.equal(await print({ ROLL_SIZE: '3' }), 0);
  assert.equal(await print({ ROLL_SIZE: '' }), 2); // an endless roll
  assert.equal(await print({ ROLL_SIZE: '3' }, '^XA^FO9,9^GB9,9,9^FS^PQ9^XZ~HI'), 3);

  const file = path.join(folder, 'config', 'roll', 'printer-1.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { roll: [{ rollSize: 3, labelsLeft: 0 }] });
  for (const damaged of ['{', '{}', '{"roll":[null]}', '{"roll":[{"rollSize":3,"labelsLeft":"x"}]}']) {
    fs.writeFileSync(file, damaged);
    assert.equal(await print({ ROLL_SIZE: '1' }), 1, damaged);
  }
});

test('what could not be saved is saved before the end', { skip: windows }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-headless-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const config = path.join(folder, 'config');
  fs.writeFileSync(config, 'a file where the folder should be');
  const first = await start(t, folder, { ZPL_PAPER_OUT: 'true' });
  await first.send('^XA^DFE:FORM.ZPL^FS^FO9,9^FN1^FS^XZ^XA^FO9,9^GB9,9^FS^XZ~HI');
  await new Promise((resolve) => setTimeout(resolve, 500)); // it has tried
  fs.rmSync(config);
  await first.stop();

  const second = await start(t, folder, { ZPL_PAPER_OUT: 'true' });
  await until(() => /Stored files: E:FORM.ZPL\nLabels from before the restart: 1/.test(second.output()));
});
