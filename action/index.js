/** The GitHub Action, see action.yml: checks ZPL files, and starts a printer for the next steps. */
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { SERVER_VARIABLES } = require('../core/environment');
const { ZplPrinter } = require('../js-client');
const { checkFiles, isFailure, oneOf, readCheckInputs, readInput } = require('./check');
const { annotation, countProblems, describeCounts, logLine, summary, toNotes } = require('./report');

const ROOT = path.join(__dirname, '..');
const { env } = process;
const READY_MS = 30000;

const port = (name) =>
  readInput(name, (value) => /^\d+$/.test(value) && value > 0 && value < 65536, 'a port from 1 to 65535');

function readInputs() {
  return {
    ...readCheckInputs(),
    start: oneOf('start', ['true', 'false']) === 'true',
    port: port('port'),
    apiPort: port('api-port'),
  };
}

function setOutputs(outputs) {
  const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, lines.join(''));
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

// Variables of the workflow are for its applications, but some of them have the names of settings of the emulator
const isForPrinter = (name) => SERVER_VARIABLES.includes(name.toUpperCase());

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
    env: {
      ...Object.fromEntries(Object.entries(env).filter(([name]) => !isForPrinter(name))),
      PORT: apiPort,
      CONFIG_DIR: folder,
    },
  });
  server.unref(); // it must not keep this step running, also when something fails below
  let hasStopped = false;
  server.on('exit', () => (hasStopped = true));
  const url = `http://127.0.0.1:${apiPort}`;
  const printer = new ZplPrinter(url);
  const end = Date.now() + READY_MS;
  for (let isReady = false; !isReady;) {
    try {
      await printer.ready({ timeout: 500 });
      isReady = true;
    } catch (err) {
      if (hasStopped) throw new Error(`The emulator stopped:\n${fs.readFileSync(logFile, 'utf8')}`);
      if (err.status || Date.now() > end) throw err; // it answers, or never will
    }
  }
  await printer.configure({ ...paper, port, saveLabels: true, filetype: '1', path: labels });
  await printer.start();
  console.log(`The printer listens on port ${port}, its HTTP API is ${url}`);
  return { url, labels, pid: server.pid };
}

async function run() {
  const inputs = readInputs();
  const clients = ['js-client', 'java-client', 'python-client', 'dotnet-client'];
  setOutputs(Object.fromEntries(clients.map((folder) => [folder, path.join(ROOT, folder)])));
  if (inputs.start) setOutputs(await startPrinter(inputs));
  if (!inputs.files.length) return;

  const folder = env.GITHUB_WORKSPACE || process.cwd();
  const { files, problems, skipped } = await checkFiles(folder, inputs.files, inputs.paper);
  for (const problem of problems) console.log(annotation(problem));
  for (const note of toNotes(skipped)) console.log(logLine(note));
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, summary(files, problems, skipped));
  console.log(describeCounts(files, problems, skipped));
  setOutputs(countProblems(problems));
  if (isFailure(problems, inputs.failOn)) process.exitCode = 1;
}

// process.exit() is not used here: Node.js 24 sometimes hangs in it while V8 compiles code in the background
run().catch((err) => {
  console.log(annotation({ severity: 'error', message: err.message }));
  process.exitCode = 1;
});
