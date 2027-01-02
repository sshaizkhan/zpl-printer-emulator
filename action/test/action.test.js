const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');
const { defaults } = require('../../core');
const { SERVER_VARIABLES, readEnvironment } = require('../../core/environment');
const { ZplPrinter } = require('../../js-client');
const { findFiles } = require('../find-files');
const { annotation, codeQuality, summary } = require('../report');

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

async function run(file, env) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', file)], { env: { ...process.env, ...env } });
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (log += data));
  const code = await new Promise((resolve) => child.on('close', resolve));
  return { code, log };
}

const toInputs = (values) =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value]));

async function runAction(inputs, env) {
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
  const { code, log } = await run('index.js', {
    ...env,
    ...toInputs(all),
    GITHUB_WORKSPACE: folder,
    RUNNER_TEMP: folder,
    GITHUB_OUTPUT: outputFile,
    GITHUB_STEP_SUMMARY: summaryFile,
  });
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

test('a link counts like the file or the folder that it leads to', { skip: process.platform === 'win32' }, (t) => {
  const root = path.join(folder, 'links');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['labels/deep', 'shared/labels']) fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.writeFileSync(path.join(root, 'cut.zpl'), '');
  fs.writeFileSync(path.join(root, 'shared/labels/own.zpl'), '');
  for (const [name, target] of [
    ['labels/link.zpl', '../cut.zpl'],
    ['labels/shared', '../shared'],
    ['labels/deep/up', '..'], // these lead back
    ['labels/self', 'self'],
    ['shared/here', '.'],
    ['shared/labels/all', '../../labels'],
    ['labels/gone.zpl', 'nothing'],
  ])
    fs.symlinkSync(target, path.join(root, name));

  assert.deepEqual(findFiles(root, ['labels/link.zpl']), ['labels/link.zpl']);
  assert.deepEqual(findFiles(root, ['labels/*.zpl']), ['labels/link.zpl']);
  assert.deepEqual(findFiles(root, ['labels/**/*.zpl']), ['labels/link.zpl', 'labels/shared/labels/own.zpl']);
  assert.deepEqual(findFiles(root, ['shared/here/here/*/own.zpl']), ['shared/here/here/labels/own.zpl']);
  assert.throws(() => findFiles(root, ['labels/gone.zpl']), /No file matches/);
});

test('only the folders that a pattern can match are read', (t) => {
  const { readdirSync } = fs;
  const read = [];
  t.mock.method(fs, 'readdirSync', (name, ...args) => {
    read.push(path.relative(folder, name).replaceAll('\\', '/'));
    return readdirSync(name, ...args);
  });
  for (const [pattern, expected] of [
    ['labels/*.zpl', ['', 'labels']],
    ['./labels/*.zpl', ['', 'labels']],
    ['lab*/d??p/*.zpl', ['', 'labels', 'labels/deep']],
    ['labels/**', ['', 'labels', 'labels/deep']],
    ['labels/**.zpl', ['', 'labels', 'labels/deep']],
    ['readme.txt', ['']],
    ['{labels/deep,labels}/error.zpl', ['', '', 'labels', 'labels', 'labels/deep']],
  ]) {
    read.length = 0;
    findFiles(folder, [pattern]);
    assert.deepEqual(read.sort(), expected, pattern);
  }
});

test('alternatives in braces are patterns too', () => {
  const names = [
    'labels/bad.zpl',
    'labels/even.zpl',
    'labels/sub/deep.zpl',
    'other/x.zpl',
    'odd/{a.zpl',
    'odd/a},b.zpl',
  ];
  const braces = path.join(folder, 'braces');
  for (const name of names) {
    fs.mkdirSync(path.dirname(path.join(braces, name)), { recursive: true });
    fs.writeFileSync(path.join(braces, name), '');
  }
  const [bad, even, deep, other, open, close] = names;
  for (const [pattern, expected] of [
    ['{labels/**,other}/*.zpl', [bad, even, deep, other]],
    ['labels/{b*,e*}.zpl', [bad, even]],
    ['{labels/{bad,sub/*},other/?}.zpl', [bad, deep, other]],
    ['{./labels,none}/bad.zpl', [bad]],
    ['labels/bad{,.old}.zpl', [bad]],
    ['odd/{?.zpl', [open]],
    ['odd/{a.{zpl,prn}', [open]],
    ['odd/a},b.zpl', [close]],
  ]) {
    assert.deepEqual(findFiles(braces, [pattern]), expected.sort(), pattern);
  }
  for (const pattern of ['labels/b.d.zpl', 'labels/(bad|even).zpl', 'labels/{b.d,[be]*}.zpl', 'labels/ba+d.zpl']) {
    assert.throws(() => findFiles(braces, [pattern]), /No file matches/, pattern);
  }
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

const MANY = `${'^XA stray^XZ\n'.repeat(150)}^XA^F050,50^XZ`;

test('an error after many warnings fails the step, and the numbers are those of all problems', async () => {
  fs.writeFileSync(path.join(folder, 'many.txt'), MANY);
  const { code, log, outputs, summary } = await runAction({ files: 'many.txt' });
  assert.equal(code, 1);
  assert.match(log, /^::error file=many.txt,line=151,/m);
  assert.match(log, /^::notice .*Left out: 51 warnings$/m);
  for (const text of [log, summary]) assert.match(text, /^1 file checked: 1 error, 150 warnings$/m);
  assert.deepEqual([outputs.errors, outputs.warnings], ['1', '150']);

  const gitlab = await runGitLab({ files: 'many.txt' });
  assert.equal(gitlab.code, 1);
  assert.match(gitlab.log, /^error: many.txt:151:.*\ninfo: .*Left out: 51 warnings\n.*1 error, 150 warnings$/m);
  assert.deepEqual(readReport().at(-2).location, { path: 'many.txt', lines: { begin: 151 } });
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

  for (const start of [true, false]) {
    const inches = await runAction({ start, width: 101, height: 152, files: 'labels/good.zpl' });
    assert.equal(inches.code, 1);
    assert.match(inches.log, /::error .*width must be above 0 and at most 15 inches, not 101\. Is the unit right\?/);
  }
  const mm = await runAction({ width: 101, height: 152, unit: 'mm', files: 'labels/good.zpl' });
  assert.equal(mm.code, 0, mm.log);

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
    net.connect(port, '127.0.0.1').end(files['labels/good.zpl']);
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

// As a workflow or job can have them for an application
const OTHERS = {
  LABELARY_URL: 'http://127.0.0.1:1',
  PROFILE: 'release',
  MODEL: 'T',
  ROLL_SIZE: '1',
  IS_ON: 'false',
  ZPL_PAPER_OUT: 'true',
  PASSWORD: 'x',
};

test('the printer does not take its settings from the variables of the workflow', async () => {
  const [port, apiPort] = [await freePort(), await freePort()];
  const inputs = { start: true, port, api_port: apiPort, width: 50, height: 30, unit: 'mm', density: 12 };
  const { code, log, outputs } = await runAction(inputs, OTHERS);
  assert.equal(code, 0, log);
  try {
    const configs = await new ZplPrinter(outputs.url).config();
    const expected = { ...defaults, width: '50', height: '30', unit: '3', density: '12', port: String(port) };
    const own = {
      isOn: true,
      saveLabels: true,
      filetype: '1',
      path: outputs.labels,
      id: configs.id,
      name: configs.name,
    };
    assert.deepEqual(configs, { ...expected, ...own });
    // Labelary would get the label
    net.connect(port, '127.0.0.1').end(files['labels/good.zpl']);
    await new ZplPrinter(outputs.url).waitForLabel({ text: 'Hello' });
  } finally {
    process.kill(Number(outputs.pid));
  }
});

test('the step ends at once when the emulator does', async () => {
  const [port, apiPort] = [await freePort(), await freePort()];
  const start = Date.now();
  const wrongFile = path.join(folder, 'wrong.js');
  fs.writeFileSync(wrongFile, 'if (/web.server.index/.test(process.argv[1])) throw new Error("Broken at the start")');
  const { code, log } = await runAction(
    { start: true, port, api_port: apiPort },
    { NODE_OPTIONS: `--require "${wrongFile}"` }
  );
  assert.equal(code, 1);
  assert.match(log, /::error .*The emulator stopped:.*Broken at the start/);
  assert.ok(Date.now() - start < 10000, `${Date.now() - start} ms`);
});

test('the printer of GitLab CI only has the settings of the template', () => {
  const template = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'zpl-printer.yml'), 'utf8');
  const [, block] = template.match(/ {6}variables:\n((?: {8}.*\n)+)/);
  const ofService = Object.fromEntries(
    [...block.matchAll(/^ {8}([A-Z_]+): (.*)$/gm)].map(([, name, value]) => [name, value.replace(/^"(.*)"$/, '$1')])
  );
  const inputs = { WIDTH: '4', HEIGHT: '6', UNIT: 'in', DENSITY: '8' };
  for (const name of Object.keys(inputs)) assert.match(ofService[name], /^\$\[\[ inputs\.\w+ \]\]$/);
  const ofJob = Object.fromEntries(SERVER_VARIABLES.map((name) => [name, 'of the job']));
  // The web app itself reads PORT, for its own port
  const { PORT, PASSWORD, CONFIG_DIR, LABELARY_URL, ...env } = { ...ofJob, ...ofService, ...inputs };
  assert.deepEqual([PORT, PASSWORD, CONFIG_DIR, LABELARY_URL], ['4000', '', '/app/config', '']);
  assert.deepEqual(readEnvironment(env, defaults), { ...defaults, isOn: true, path: '/app/labels' });
});

function runGitLab(inputs) {
  const all = { fail_on: 'error', width: 4, height: 6, unit: 'in', density: 8, ...inputs };
  return run('gitlab.js', { ...toInputs(all), CI_PROJECT_DIR: folder });
}
const readReport = () => JSON.parse(fs.readFileSync(path.join(folder, 'gl-code-quality-report.json'), 'utf8'));

test('in GitLab, an error fails the job, and the problems are in its log and report', async () => {
  const { code, log } = await runGitLab({ files: 'labels/**/*.zpl' });

  assert.equal(code, 1);
  assert.match(log, /^error: labels\/deep\/error\.zpl:2:1: \^F0: There is no command \^F0/m);
  assert.match(log, /^3 files checked: 1 error, 2 warnings$/m);
  const report = readReport();
  assert.deepEqual(
    report.map(({ severity, location }) => [severity, location]),
    [
      ['major', { path: 'labels/deep/error.zpl', lines: { begin: 2 } }],
      ['minor', { path: 'labels/deep/error.zpl', lines: { begin: 2 } }],
      ['minor', { path: 'labels/wide.zpl', lines: { begin: 2 } }],
    ]
  );
});

test('in GitLab, warnings fail the job only if wanted', async () => {
  assert.equal((await runGitLab({ files: 'labels/wide.zpl' })).code, 0);
  assert.equal((await runGitLab({ files: 'labels/wide.zpl', fail_on: 'warning' })).code, 1);
  assert.equal(readReport().length, 1);
});

test('in GitLab, a size that cannot be printed fails the job', async () => {
  const size = { width: 101, height: 152, files: 'labels/good.zpl' };
  assert.deepEqual(await runGitLab(size), {
    code: 1,
    log: 'error: width must be above 0 and at most 15 inches, not 101. Is the unit right?\n',
  });
  assert.equal((await runGitLab({ ...size, unit: 'mm' })).code, 0);
});

test('in GitLab, no files fail the job', async () => {
  const none = await runGitLab({ files: 'nothing/*.zpl' });
  assert.deepEqual(none, { code: 1, log: 'error: No file matches nothing/*.zpl\n' });
  assert.match((await runGitLab({ files: '' })).log, /^error: files is empty/);
});

test('GitLab knows a problem again when it moves, and tells two equal ones apart', () => {
  const problem = { file: 'a.zpl', severity: 'error', line: 1, column: 1, command: '^F0', message: 'No' };
  const [first, second] = codeQuality([problem, { ...problem, line: 9 }]);
  assert.notEqual(first.fingerprint, second.fingerprint);
  assert.equal(codeQuality([{ ...problem, line: 5 }])[0].fingerprint, first.fingerprint);
});

test('an empty file gets a warning, and what was not checked is told without failing', async () => {
  const zpl = '^XA^FO50,50^BCN,80^FD{{code}}^FS^XZ';
  fs.writeFileSync(path.join(folder, 'empty.zpl'), ' \n');
  fs.writeFileSync(path.join(folder, 'template.zpl'), zpl);
  const { code, log, outputs, summary } = await runAction({ files: 'empty.zpl', fail_on: 'warning' });
  assert.equal(code, 1);
  assert.match(log, /^::warning file=empty\.zpl,line=1,col=1,title=ZPL::The file is empty/m);
  assert.match(summary, /\| warning \| `empty\.zpl:1` \|/);
  assert.equal(outputs.warnings, '1');

  const template = await runAction({ files: 'template.zpl', fail_on: 'warning' });
  assert.equal(template.code, 0);
  assert.match(template.log, /^barcode not read: template\.zpl:1:\d+: \^BC: The data has a placeholder/m);
  assert.match(template.summary, /\| barcode not read \| `template\.zpl:1` \|/);
  const { code: status, log: job } = await runGitLab({ files: 'template.zpl', fail_on: 'warning' });
  assert.equal(status, 0);
  for (const text of [template.log, job])
    assert.match(text, /^1 file checked: 0 errors, 0 warnings\. Not checked: 1 part$/m);
  assert.deepEqual(readReport(), []);
});
