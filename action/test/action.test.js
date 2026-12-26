const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');
const { ZplPrinter } = require('../../js-client');
const { findFiles } = require('../find-files');
const { annotation, summary } = require('../report');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-action-'));
after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

const files = {
  'labels/good.zpl': '^XA^FO50,50^A0N,40,40^FDHello^FS^XZ',
  'labels/deep/error.zpl': '^XA\n^F050,50^FDHello^FS\n^XZ',
  'labels/wide.zpl': '^XA\n^FO700,50^GB200,9,9^FS\n^XZ',
  'node_modules/x/other.zpl': '^XA^QQ^XZ',
  'readme.txt': 'no ZPL',
};
for (const [file, text] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  fs.writeFileSync(path.join(folder, file), text);
}

async function freePort() {
  const server = net.createServer().listen(0);
  await new Promise((resolve) => server.on('listening', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function runAction(inputs) {
  const outputFile = path.join(folder, 'output');
  const summaryFile = path.join(folder, 'summary');
  for (const file of [outputFile, summaryFile]) fs.writeFileSync(file, '');
  const all = {
    fail_on: 'error',
    width: 4,
    height: 6,
    unit: 'in',
    density: 8,
    start: false,
    port: 9100,
    api_port: 4000,
    ...inputs,
  };
  const env = Object.fromEntries(Object.entries(all).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value]));
  const action = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: {
      ...process.env,
      ...env,
      GITHUB_WORKSPACE: folder,
      RUNNER_TEMP: folder,
      GITHUB_OUTPUT: outputFile,
      GITHUB_STEP_SUMMARY: summaryFile,
    },
  });
  let log = '';
  for (const stream of [action.stdout, action.stderr]) stream.on('data', (data) => (log += data));
  const code = await new Promise((resolve) => action.on('close', resolve));
  const outputs = Object.fromEntries(
    fs
      .readFileSync(outputFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split(/=(.*)/).slice(0, 2))
  );
  return { code, log, outputs, summary: fs.readFileSync(summaryFile, 'utf8') };
}

test('patterns find files', () => {
  assert.deepEqual(findFiles(folder, ['labels/*.zpl']), ['labels/good.zpl', 'labels/wide.zpl']);
  assert.deepEqual(findFiles(folder, ['./**/*.zpl']), ['labels/deep/error.zpl', 'labels/good.zpl', 'labels/wide.zpl']);
  assert.deepEqual(findFiles(folder, ['labels/{good,wide}.zpl', 'labels/g??d.*']).length, 2);
  assert.throws(() => findFiles(folder, ['labels/*.prn']), /No file matches labels\/\*\.prn/);
});

test('text cannot break out of an annotation or the table', () => {
  const problem = {
    file: 'a,b:c.zpl',
    severity: 'info',
    line: 1,
    column: 2,
    command: null,
    message: '5%\n::error::|x',
  };
  assert.equal(annotation(problem), '::notice file=a%2Cb%3Ac.zpl,line=1,col=2,title=ZPL::5%25%0A::error::|x');
  assert.match(summary(['a'], [problem]), /\| 5% ::error::\\\|x \|\n$/);
});

test('an error in a file fails the step, and is shown at its line', async () => {
  const { code, log, outputs, summary } = await runAction({ files: '\nlabels/**/*.zpl\n' });

  assert.equal(code, 1);
  assert.match(log, /^::error file=labels\/deep\/error\.zpl,line=2,col=1,title=ZPL::\^F0: There is no command \^F0/m);
  assert.match(log, /^::warning file=labels\/wide\.zpl,line=2,/m);
  assert.match(log, /^3 files checked: 1 error, 2 warnings$/m);
  assert.match(summary, /\| error \| `labels\/deep\/error\.zpl:2` \|/);
  assert.equal(outputs.errors, '1');
  assert.equal(outputs.warnings, '2');
});

test('fail-on and the size of the labels count', async () => {
  const codes = await [
    { files: 'labels/wide.zpl' },
    { files: 'labels/wide.zpl', fail_on: 'warning' },
    { files: 'labels/wide.zpl', fail_on: 'warning', width: 130, height: 100, unit: 'mm' },
    { files: 'labels/**', fail_on: 'never' },
  ].reduce(async (done, inputs) => [...(await done), (await runAction(inputs)).code], []);

  assert.deepEqual(codes, [0, 1, 0, 0]);
});

test('a wrong input or no matching file fails the step', async () => {
  const wrong = await runAction({ density: 7 });
  assert.equal(wrong.code, 1);
  assert.match(wrong.log, /::error .*density must be 6, 8, 12, 24, not "7"/);

  const none = await runAction({ files: 'nothing/*.zpl' });
  assert.equal(none.code, 1);
  assert.match(none.log, /::error .*No file matches nothing/);
});

test('the printer keeps running for the next steps', async () => {
  const [port, apiPort] = [await freePort(), await freePort()];
  const { code, log, outputs } = await runAction({ start: true, port, api_port: apiPort, width: 2, height: 1 });
  assert.equal(code, 0, log);

  const pid = Number(outputs.pid);
  try {
    const printer = new ZplPrinter(outputs.url);
    net.connect(port, 'localhost').end(files['labels/good.zpl']);
    const label = await printer.waitForLabel({ text: 'Hello' });
    assert.deepEqual([label.width, label.height], [2, 1]);
    assert.equal(fs.readdirSync(outputs.labels).length, 1);

    const second = await runAction({ start: true, port: await freePort(), api_port: apiPort });
    assert.equal(second.code, 1);
    assert.match(second.log, /::error .*Port \d+ is already in use/);
  } finally {
    process.kill(pid);
  }
});
