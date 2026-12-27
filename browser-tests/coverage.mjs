// Runs all tests, and reports which lines of the code they have run. Usage:
//   npm run coverage                    all of it, about a minute
//   npm run coverage -- core browser    only these parts
import { spawn } from 'node:child_process';
import { appendFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { CoverageReport } from 'monocart-coverage-reports';
import options, { FOLDER, ROOT } from './coverage-options.mjs';

const MINIMUM = { lines: 96, branches: 89 }; // percent, of all parts together
const CLIENT_FOLDER = path.join(FOLDER, 'client');

const node = (folder, ...files) => [folder, process.execPath, ['--test', ...files]];
const npx = (folder, ...args) => [folder, 'npx', args];
const PARTS = {
  core: [node('core')],
  server: [node('web/server')],
  client: [node('js-client')],
  action: [node('.', 'action/test/action.test.js', 'desktop/old-settings.test.js')],
  browser: [
    npx('web/client', 'vite', 'build', '--sourcemap', '--outDir', CLIENT_FOLDER, '--emptyOutDir', '--logLevel', 'warn'),
    npx('browser-tests', 'playwright', 'test', '--project=chromium', '--trace', 'off'),
  ],
};

const run = ([folder, command, args], env) =>
  new Promise((resolve, reject) => {
    let output = '';
    const child = spawn(command, args, {
      cwd: path.join(ROOT, folder),
      env: { ...process.env, ...env },
      shell: command === 'npx' && process.platform === 'win32',
    });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(output))));
  });

const chosen = process.argv.slice(2);
const unknown = chosen.find((name) => !PARTS[name]);
if (unknown) throw new Error(`There is no part ${unknown}, only ${Object.keys(PARTS).join(', ')}`);
const names = chosen.length ? chosen : Object.keys(PARTS);

rmSync(FOLDER, { recursive: true, force: true });
const results = await Promise.allSettled(
  names.map(async (name) => {
    const env = { NODE_V8_COVERAGE: path.join(FOLDER, 'node', name), COVERAGE: '1', CLIENT_FOLDER };
    // Tools such as Vite are not what is measured
    for (const step of PARTS[name]) await run(step, step[1] === 'npx' ? { ...env, NODE_V8_COVERAGE: '' } : env);
    console.log(`${name}: passed`);
  })
);
for (const [i, { reason }] of results.entries()) if (reason) console.error(`${names[i]}: failed\n${reason.message}`);

const report = new CoverageReport(options);
for (const name of names.filter((part) => part !== 'browser')) await report.addFromDir(path.join(FOLDER, 'node', name));
const { files, summary } = await report.generate();

/** The covered percentage of the files that a part of the repository has. */
function percentOf(metric, folder) {
  const all = files.filter(({ sourcePath }) => sourcePath.startsWith(folder)).map((file) => file.summary[metric]);
  const sum = (key) => all.reduce((total, value) => total + value[key], 0);
  return sum('total') ? `${((100 * sum('covered')) / sum('total')).toFixed(1)}%` : '-';
}
const table = [
  '| Tested code | Lines | Branches |',
  '| --- | ---: | ---: |',
  ...['core/', 'web/server/', 'web/client/', 'js-client/', 'action/', 'desktop'].map(
    (folder) => `| ${folder} | ${percentOf('lines', folder)} | ${percentOf('branches', folder)} |`
  ),
  `| **All** | **${summary.lines.pct}%** | **${summary.branches.pct}%** |`,
].join('\n');
console.log(`\n${table}\n\nThe lines that no test runs are in ${path.join(FOLDER, 'index.html')}`);
const { GITHUB_STEP_SUMMARY } = process.env;
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${table}\n`);

const isAll = !chosen.length; // the minimum is only for all parts together
const low = Object.entries(MINIMUM).filter(([metric, minimum]) => isAll && summary[metric].pct < minimum);
for (const [metric, minimum] of low) console.error(`Too few ${metric} are tested. The minimum is ${minimum}%.`);
if (low.length || results.some(({ reason }) => reason)) process.exit(1);
