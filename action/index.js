/** The GitHub Action, see action.yml: checks ZPL files, and starts a printer for the next steps. */
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { VirtualPrinter, defaults } = require('../core');
const { ZplPrinter } = require('../js-client');
const { findFiles } = require('./find-files');
const { annotation, countProblems, describeCounts, summary } = require('./report');

const ROOT = path.join(__dirname, '..');
const UNITS = { in: '1', cm: '2', mm: '3' };
const { env } = process;

function readInput(name, isValid, expected) {
  const value = (env[`INPUT_${name.toUpperCase().replace(/-/g, '_')}`] ?? '').trim();
  if (!isValid(value)) throw new Error(`${name} must be ${expected}, not "${value}"`);
  return value;
}
const oneOf = (name, values) => readInput(name, (value) => values.includes(value), values.join(', '));
const size = (name) => readInput(name, (value) => Number(value) > 0, 'a number above 0');
const port = (name) =>
  readInput(name, (value) => /^\d+$/.test(value) && value > 0 && value < 65536, 'a port from 1 to 65535');

function readInputs() {
  return {
    files: (env.INPUT_FILES ?? '').split('\n').flatMap((line) => line.trim() || []),
    failOn: oneOf('fail-on', ['error', 'warning', 'never']),
    paper: {
      width: size('width'),
      height: size('height'),
      unit: UNITS[oneOf('unit', Object.keys(UNITS))],
      density: oneOf('density', ['6', '8', '12', '24']),
    },
    start: oneOf('start', ['true', 'false']) === 'true',
    port: port('port'),
    apiPort: port('api-port'),
  };
}

function setOutputs(outputs) {
  const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, lines.join(''));
}

async function checkFiles(patterns, paper) {
  const folder = env.GITHUB_WORKSPACE || process.cwd();
  const files = findFiles(folder, patterns);
  const problems = [];
  for (const file of files) {
    // Each file gets a new printer, without what other files have stored or set
    const printer = new VirtualPrinter({ ...defaults, ...paper });
    const found = await printer.check(fs.readFileSync(path.join(folder, file), 'utf8'));
    problems.push(...found.map((problem) => ({ file, ...problem })));
  }
  for (const problem of problems) console.log(annotation(problem));
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, summary(files, problems));
  console.log(describeCounts(files, problems));
  return countProblems(problems);
}

async function checkIsFree(port) {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.on('error', (err) =>
      reject(err.code === 'EADDRINUSE' ? new Error(`Port ${port} is already in use. Set another one.`) : err)
    );
    server.listen(port, '0.0.0.0', () => server.close(resolve));
  });
}

// The server keeps running after this step. GitHub stops it at the end of the job.
async function startPrinter({ paper, port, apiPort }) {
  await checkIsFree(port);
  await checkIsFree(apiPort);
  const folder = fs.mkdtempSync(path.join(env.RUNNER_TEMP || os.tmpdir(), 'zpl-printer-'));
  const labels = path.join(folder, 'labels');
  const logFile = path.join(folder, 'server.log');
  fs.mkdirSync(labels);
  const log = fs.openSync(logFile, 'a');
  const server = spawn(process.execPath, [path.join(ROOT, 'web', 'server', 'index.js')], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
    env: { ...env, PORT: apiPort, CONFIG_DIR: folder, PASSWORD: '' }, // a password of the workflow is not meant for it
  });
  server.unref(); // it must not keep this step running, also when something fails below
  const stopped = new Promise((_, reject) => {
    server.on('exit', () => reject(new Error(`The emulator stopped:\n${fs.readFileSync(logFile, 'utf8')}`)));
  });
  const url = `http://127.0.0.1:${apiPort}`;
  const printer = new ZplPrinter(url);
  await Promise.race([printer.ready(), stopped]);
  await printer.configure({ ...paper, port, saveLabels: true, filetype: '1', path: labels });
  await printer.start();
  console.log(`The printer listens on port ${port}, its HTTP API is ${url}`);
  return { url, labels, pid: server.pid };
}

async function run() {
  const inputs = readInputs();
  setOutputs({ 'js-client': path.join(ROOT, 'js-client'), 'python-client': path.join(ROOT, 'python-client') });
  if (inputs.start) setOutputs(await startPrinter(inputs));
  if (!inputs.files.length) return;

  const { errors, warnings } = await checkFiles(inputs.files, inputs.paper);
  setOutputs({ errors, warnings });
  const isFailure = { error: errors, warning: errors + warnings, never: 0 }[inputs.failOn] > 0;
  if (isFailure) process.exitCode = 1;
}

// process.exit() is not used here: Node.js 24 sometimes hangs in it while V8 compiles code in the background
run().catch((err) => {
  console.log(annotation({ severity: 'error', message: err.message }));
  process.exitCode = 1;
});
