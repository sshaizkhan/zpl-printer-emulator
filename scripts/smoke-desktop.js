// Starts the packaged desktop app, then checks that it answers a command and draws a label.
// Usage: node scripts/smoke-desktop.js (after `yarn package`, Node.js 22 or later)
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const EXECUTABLES = {
  linux: 'zpl-printer',
  win32: 'zpl-printer.exe',
  darwin: 'ZPL Printer.app/Contents/MacOS/zpl-printer',
};
const PRINTER_PORT = 9100; // the default of a new printer
const DEBUG_PORT = 9333;
const TIMEOUT_MS = 60000;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, attempt) {
  const end = Date.now() + TIMEOUT_MS;
  let problem;
  while (Date.now() < end) {
    try {
      const result = await attempt();
      if (result) return result;
      problem = 'not yet';
    } catch (err) {
      problem = err.cause?.code || err.message;
    }
    await wait(300);
  }
  throw new Error(`${what}: gave up after ${TIMEOUT_MS / 1000} s (${problem})`);
}

function send(data, isComplete) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(PRINTER_PORT, '127.0.0.1', () => sock.write(data));
    let reply = '';
    const finish = () => {
      sock.destroy();
      resolve(reply);
    };
    sock.on('data', (chunk) => {
      reply += chunk;
      if (isComplete(reply)) finish();
    });
    sock.on('error', reject);
    sock.setTimeout(5000, finish);
  });
}

// Runs an expression in the app's window
async function evaluate(expression) {
  const pages = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
  const page = pages.find(({ type }) => type === 'page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      socket.onopen = () =>
        socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
      socket.onmessage = ({ data }) => resolve(JSON.parse(data).result.result.value);
      socket.onerror = () => reject(new Error('Cannot talk to the window'));
    });
  } finally {
    socket.close();
  }
}

async function main() {
  const folder = path.join(__dirname, '..', 'out', `ZPL Printer-${process.platform}-${process.arch}`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-desktop-'));
  const args = [`--user-data-dir=${profile}`, `--remote-debugging-port=${DEBUG_PORT}`];
  if (process.platform === 'linux') args.push('--no-sandbox'); // needs root to set up
  const app = spawn(path.join(folder, EXECUTABLES[process.platform]), args, { stdio: 'inherit' });
  const exited = new Promise((resolve, reject) => {
    app.on('error', reject);
    app.on('exit', (code, signal) => reject(new Error(`The app stopped by itself (${signal || code})`)));
  });
  try {
    await Promise.race([check(), exited]);
  } catch (err) {
    console.error(err); // now, in case the app does not stop
    process.exitCode = 1;
  } finally {
    app.removeAllListeners('exit');
    if (app.exitCode === null && app.pid) {
      const stopped = new Promise((resolve) => app.once('exit', resolve));
      app.kill();
      const force = setTimeout(() => app.kill('SIGKILL'), 5000);
      await stopped;
      clearTimeout(force);
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10 });
  }
}

async function check() {
  const reply = await until('Printer port', () => send('~HI', (text) => text.endsWith('\r\n')));
  assert.match(reply, /^\x02ZPL-EMULATOR,V[\d.]+,8,\d+KB\x03\r\n$/);
  console.log('Answers ~HI');

  await send('^XA^FO50,50^A0N,60,60^FDHello^FS^XZ~HI', (text) => text.length > 0);
  const width = await until('Label', () => evaluate("document.querySelector('.strip img')?.naturalWidth"));
  assert.equal(width, 812); // 4 inches at 203 dpi
  console.log('Draws a label');

  const { status } = await fetch(`${await evaluate('location.origin')}/api/labels`);
  assert.equal(status, 403); // only the window may control the printers
  assert.equal(await evaluate('typeof window.desktop.chooseFolder'), 'function');
  console.log('Is closed to other programs');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
