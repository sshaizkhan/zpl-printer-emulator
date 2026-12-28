// Runs the templates for GitLab CI on this machine, with Docker, rsync and gitlab-ci-local instead of a GitLab runner.
// Usage: node scripts/smoke-gitlab.js <web image>
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [image] = process.argv.slice(2);
const ROOT = path.join(__dirname, '..');
const EXAMPLE = path.join(ROOT, 'examples', 'node');

/** Runs a pipeline in a new repository. Returns its log and the result of each job. */
function runPipeline(pipeline, addFiles) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-gitlab-'));
  const git = (...args) => execFileSync('git', args, { cwd: folder });
  try {
    fs.cpSync(path.join(ROOT, 'templates'), path.join(folder, 'templates'), { recursive: true });
    fs.writeFileSync(path.join(folder, '.gitlab-ci.yml'), pipeline);
    addFiles(folder);
    git('init', '--quiet', '--initial-branch=main');
    git('remote', 'add', 'origin', 'https://gitlab.com/example/labels.git');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '--message=Test');
    const { stdout, stderr } = spawnSync(
      'npx',
      ['--yes', 'gitlab-ci-local@4.76.1', '--pull-policy=if-not-present', '--color=false'],
      { cwd: folder, encoding: 'utf8' }
    );
    const log = stdout + stderr;
    console.log(log);
    const results = [...log.matchAll(/^ (PASS|FAIL) +(\S+)/gm)].map(([, result, job]) => [job, result]);
    return { log, results: Object.fromEntries(results) };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

const example = fs
  .readFileSync(path.join(EXAMPLE, '.gitlab-ci.yml'), 'utf8')
  .replace(/remote: .*(\/templates\/.*\.yml)\n( +)inputs:\n/, `local: $1\n$2inputs:\n$2  image: ${image}\n`)
  .replace(/remote: .*(\/templates\/.*\.yml)\n/, `local: $1\n    inputs:\n      image: ${image}\n`)
  .replace('--no-save zpl-printer-client', '--no-save ./client');
assert.doesNotMatch(example, /remote:/);
assert.deepEqual(
  runPipeline(example, (folder) => {
    for (const name of ['labels', 'src', 'test', 'package.json']) {
      fs.cpSync(path.join(EXAMPLE, name), path.join(folder, name), { recursive: true });
    }
    fs.mkdirSync(path.join(folder, 'client'));
    for (const name of ['index.js', 'package.json']) {
      fs.cpSync(path.join(ROOT, 'js-client', name), path.join(folder, 'client', name));
    }
  }).results,
  { 'zpl-check': 'PASS', test: 'PASS' }
);

const check = (job, file, failOn) => `
  - local: /templates/zpl-check.yml
    inputs: { job: ${job}, files: '${file}', fail-on: ${failOn}, image: ${image} }`;
const { log, results } = runPipeline(
  `
include:${check('wrong-command', 'wrong.zpl', 'error')}${check('covered-allowed', 'covered.zpl', 'error')}${check('covered', 'covered.zpl', 'warning')}${check('no-files', 'none/*.zpl', 'error')}
  - local: /templates/zpl-printer.yml
    inputs: { image: ${image}, width: 50, height: 30, unit: mm, density: 12, alias: label-printer }
  - local: /templates/zpl-printer.yml
    inputs: { job: .no-printer, image: 'node:24-alpine', timeout: 2 }

# Of the application, not of the printer
variables: { PORT: '3000', PASSWORD: secret }

settings:
  extends: .zpl-printer
  image: node:24-alpine
  before_script:
    - !reference [.zpl-printer, before_script]
    - echo own step
  script:
    - wget -q -O - "$ZPL_PRINTER_URL/api/config"
    - nc -z -w 5 "$ZPL_PRINTER_HOST" 9100

no-answer:
  extends: .no-printer
  image: node:24-alpine
  script:
    - echo not reached
`,
  (folder) => {
    fs.writeFileSync(path.join(folder, 'wrong.zpl'), '^XA\n^F050,50^A0N,40^FDHello^FS\n^XZ\n');
    fs.writeFileSync(
      path.join(folder, 'covered.zpl'),
      '^XA\n^FO50,50^BY3^BCN,100^FD12345678^FS\n^FO50,50^GB300,100,100^FS\n^XZ\n'
    );
  }
);
assert.deepEqual(results, {
  'wrong-command': 'FAIL',
  'covered-allowed': 'PASS',
  covered: 'FAIL',
  'no-files': 'FAIL',
  settings: 'PASS',
  'no-answer': 'FAIL',
});
assert.match(log, /error: wrong\.zpl:2:1: \^F0: There is no command/);
assert.match(log, /warning: covered\.zpl:2:1: \^BC: A scanner cannot read it/);
assert.match(log, /error: No file matches none/);
assert.match(log, /"density":"12","width":"50","height":"30","unit":"3"/);
assert.match(log, /> Printer: label-printer:9100[^]*> own step/);
assert.match(log, /The printer did not answer at http:\/\/zpl-printer:4000 within 2 seconds/);
assert.doesNotMatch(log, /> not reached/);
console.log('The templates for GitLab CI work');
