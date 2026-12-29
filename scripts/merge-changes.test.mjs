import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('merge-changes.sh', import.meta.url));

// In place of GitHub's command line program. It writes down each call, and answers like GitHub.
const GH = `#!/usr/bin/env bash
echo "$*" >> "$CALLS"
case "$*" in
  *git/trees*) cat > /dev/null; echo tree ;;
  *git/commits*) echo commit ;;
  *git/ref/heads/master*) if grep -q /merge "$CALLS"; then echo "$MASTER_LATER"; else echo "$MASTER"; fi ;;
  *branches/master*) [ -n "$REQUIRED" ] && echo "$REQUIRED" ;;
  *DELETE*) ;;
  */merge*) [ "$(grep -c /merge "$CALLS")" -gt "$REFUSALS" ] ;;
  */pulls*) [ -n "$MAY_CREATE" ] && echo 7 ;;
esac
`;

function run(t, { refusals = 0, mayCreate = 'yes', master, masterLater, required = ['validate-pr'] } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'merge-changes-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet');
  writeFileSync(join(folder, 'file.txt'), 'old');
  git('add', '.');
  git('-c', 'user.name=x', '-c', 'user.email=x', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'x');
  writeFileSync(join(folder, 'file.txt'), 'new');
  writeFileSync(join(folder, 'gh'), GH, { mode: 0o755 });

  const calls = join(folder, 'calls');
  const env = {
    ...process.env,
    PATH: folder + delimiter + process.env.PATH,
    CALLS: calls,
    MASTER: master ?? git('rev-parse', 'HEAD'),
    MASTER_LATER: masterLater ?? git('rev-parse', 'HEAD'),
    REFUSALS: refusals,
    MAY_CREATE: mayCreate,
    REQUIRED: required.join('\n'),
    MERGE_DELAY: 0,
    GITHUB_REPOSITORY: 'me/printer',
    GITHUB_RUN_ID: 1,
    GITHUB_RUN_ATTEMPT: 1,
    GITHUB_SERVER_URL: 'https://github.com',
  };
  const { status, stdout } = spawnSync('bash', [SCRIPT, 'Set the version'], { cwd: folder, env, encoding: 'utf8' });
  return { status, stdout, calls: readFileSync(calls, 'utf8').trim().split('\n') };
}

test('the change is merged with a pull request, also when GitHub is not ready at once', (t) => {
  const { status, calls } = run(t, { refusals: 2 });
  assert.equal(status, 0);
  const merges = calls.filter((call) => call.includes('/merge'));
  assert.equal(merges.length, 3);
  assert.match(merges[0], /pulls\/7\/merge .*sha=commit .*commit_title=Set the version \(#7\)/);
  assert.match(calls.at(-1), /DELETE .*heads\/automatic\//);
  const check = calls.findIndex((call) => /statuses\/commit .*state=success .*context=validate-pr/.test(call));
  assert.ok(check !== -1 && check < calls.indexOf(merges[0]));
});

test('every check that master requires is set before the merge, once each', (t) => {
  const required = ['Code checks', 'VS Code extension (Linux, oldest VS Code)', 'validate-pr'];
  const { status, calls } = run(t, { required });
  assert.equal(status, 0);
  const checks = calls
    .slice(
      0,
      calls.findIndex((call) => call.includes('/merge'))
    )
    .filter((call) => /statuses/.test(call));
  assert.ok(checks.every((call) => /statuses\/commit .*state=success/.test(call)));
  assert.deepEqual(checks.map((call) => call.match(/context=(.*) -f description=/)[1]).sort(), required);
});

test('the check of the template is set also when the required ones cannot be read', (t) => {
  const { status, stdout, calls } = run(t, { required: [] });
  assert.equal(status, 0);
  assert.match(stdout, /::warning::.*required checks/);
  assert.equal(calls.filter((call) => /statuses\/commit .*context=validate-pr/.test(call)).length, 1);
});

test('nothing is changed when master has moved on', (t) => {
  const { status, calls } = run(t, { master: 'newer' });
  assert.equal(status, 2);
  assert.ok(!calls.some((call) => /git\/refs|pulls/.test(call)));
});

test('it stops when master moves on before the merge', (t) => {
  const { status, calls } = run(t, { refusals: 9, masterLater: 'newer' });
  assert.equal(status, 2);
  assert.equal(calls.filter((call) => call.includes('/merge')).length, 1);
  assert.match(calls.at(-1), /DELETE/);
});

test('it says which setting is missing, and leaves no branch behind', (t) => {
  for (const [options, message] of [
    [{ mayCreate: '' }, /::error::.*Allow GitHub Actions to create/],
    [{ refusals: 9 }, /::error::Pull request #7 was not merged/],
  ]) {
    const { status, stdout, calls } = run(t, options);
    assert.equal(status, 1);
    assert.match(stdout, message);
    assert.match(calls.at(-1), /DELETE/);
  }
});
