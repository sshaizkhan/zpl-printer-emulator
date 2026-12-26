// Starts both Docker images without internet access and checks that they print a label.
// Usage: node scripts/smoke-docker.js <web image> <headless image>
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const [webImage, headlessImage] = process.argv.slice(2);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const LABEL = '^XA^FO50,50^A0N,60,60^FDHello^FS^XZ';

// Runs a script in the container, because without a network its ports cannot be published
function check(image, options, script) {
  const id = docker('run', '-d', '--network', 'none', ...options, image);
  try {
    return docker(
      'exec',
      id,
      'node',
      '-e',
      `
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const until = async (attempt) => {
        for (let i = 0; i < 100; i++) {
          const result = await Promise.resolve().then(attempt).catch(() => null);
          if (result) return result;
          await wait(200);
        }
        throw new Error('Gave up waiting');
      };
      (async () => { ${script} })().catch((err) => { console.error(err); process.exit(1); });
    `
    );
  } catch (err) {
    console.error(docker('logs', id));
    throw err;
  } finally {
    const start = Date.now();
    docker('stop', id);
    assert.ok(Date.now() - start < 8000, 'It does not stop when Docker asks it to');
    docker('rm', '-f', id);
  }
}

assert.equal(
  check(
    webImage,
    ['-e', 'WIDTH=2', '-e', 'HEIGHT=1'],
    `
  const api = 'http://127.0.0.1:4000';
  await until(() => fetch(api + '/api/config'));
  const page = await (await fetch(api)).text();
  require('net').connect(9100, '127.0.0.1').end('${LABEL}');
  const labels = await (await fetch(api + '/api/labels/wait')).json();
  const licenses = await (await fetch(api + '/licenses/THIRD_PARTY.txt')).text();
  console.log(page.includes('id="root"'), licenses.includes('SIL OPEN FONT LICENSE'), labels[0].fields[0].data, labels[0].width, labels[0].height, labels[0].image.slice(0, 22));
`
  ),
  'true true Hello 2 1 data:image/png;base64,'
);
console.log('The web image serves its page and prints');

assert.equal(
  check(
    headlessImage,
    ['-e', 'SAVE_LABELS=true', '-e', 'FILETYPE=1'],
    `
  const fs = require('fs');
  const net = require('net');
  const send = () => new Promise((resolve, reject) => {
    const sock = net.connect(9100, '127.0.0.1', () => sock.write('~DGE:LOGO.GRF,1,1,FF${LABEL}~HI'));
    sock.on('data', (data) => { sock.destroy(); resolve(String(data)); });
    sock.on('error', reject);
  });
  const reply = await until(send);
  const stored = await until(() => fs.readFileSync('/app/config/stored-files/printer-1.json', 'utf8'));
  const image = await until(() => fs.readFileSync('/app/labels/LBL000001.png'));
  fs.accessSync('/app/LICENSE');
  console.log(reply.includes('ZPL-EMULATOR'), stored.includes('LOGO'), image.toString('latin1', 1, 4));
`
  ),
  'true true PNG'
);
console.log('The headless image answers, and saves labels and stored files');
