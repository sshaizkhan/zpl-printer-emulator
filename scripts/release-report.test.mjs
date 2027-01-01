import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHANNELS, STATES, inspect, toMarkdown, waitFor } from './release-report.mjs';

const VERSION = '6.15.0';
const channelOf = (job) => CHANNELS.find((channel) => channel.job === job);
const json = (body) => Response.json(body);
const notFound = () => new Response(null, { status: 404 });

// Answers of the channels that have the version
const ANSWERS = [
  ['api.github.com/repos/sshaizkhan/zpl-printer-emulator/releases/tags/v6.15.0', () => json({ draft: false })],
  ['ghcr.io/token', () => json({ token: 'x' })],
  ['ghcr.io/v2/sshaizkhan/zpl-printer-emulator/manifests/6.15.0', () => new Response()],
  ['registry.npmjs.org/zpl-printer-client/6.15.0', () => json({ version: VERSION })],
  ['pypi.org/pypi/zpl-printer-client/6.15.0/json', () => json({ info: { version: VERSION } })],
  [
    'marketplace.visualstudio.com',
    () => json({ results: [{ extensions: [{ versions: [{ version: '6.16.0' }, { version: VERSION }] }] }] }),
  ],
  ['open-vsx.org/api/sshaizkhan/zpl-printer/6.15.0', () => json({ version: VERSION })],
  ['zpl-printer-client/6.15.0/zpl-printer-client-6.15.0.pom', () => new Response()],
  ['registry.npmjs.org/zpl-printer-mcp/6.15.0', () => json({ version: VERSION })],
  [
    'registry.modelcontextprotocol.io/v0.1/servers/io.github.sshaizkhan%2Fzpl-printer-emulator/versions/6.15.0',
    () => json({ server: { version: VERSION } }),
  ],
  ['api.nuget.org', () => json({ versions: ['6.14.0', VERSION] })],
];
const everything = async (url) => (ANSWERS.find(([part]) => url.includes(part))?.[1] ?? notFound)();
const nothing = async (url) => (url.includes('/token') ? json({ token: 'x' }) : notFound());

/** A time that only moves while waitFor() waits: { now, pause, waits }. */
function createTime() {
  let time = 1000;
  const waits = [];
  const pause = async (ms) => {
    waits.push(ms);
    time += ms;
  };
  return { now: () => time, pause, waits };
}

/** The state of npm after a run. */
function afterRun({ result = 'success', published = 'success', fetchUrl = everything, vars, isNew = true, ...others }) {
  const { now, pause } = others.time ?? createTime();
  return inspect(channelOf('npm'), VERSION, {
    vars: vars ?? { PUBLISH_NPM: 'true' },
    run: { needs: { npm: { result, outputs: { published } } }, isNew, found: [], ...others.run },
    fetchUrl,
    waitMs: 60000,
    now,
    pause,
  });
}

test('each channel is asked for exactly this version', async () => {
  for (const channel of CHANNELS) {
    assert.deepEqual(await waitFor(channel, VERSION, { fetchUrl: everything }), { isFound: true }, channel.name);
    const other = await waitFor(channel, '6.15.1', { fetchUrl: everything });
    assert.equal(other.isFound, false, channel.name);
    assert.equal((await waitFor(channel, VERSION, { fetchUrl: nothing })).isFound, false, channel.name);
  }
  const withoutHeadless = (url) => (url.endsWith('-headless') ? notFound() : everything(url));
  assert.equal((await waitFor(channelOf('docker'), VERSION, { fetchUrl: withoutHeadless })).isFound, false);
  const draft = async () => json({ draft: true });
  assert.equal((await waitFor(channelOf('release'), VERSION, { fetchUrl: draft })).isFound, false);
});

test('what this run has published is verified, and what was there before is told apart', async () => {
  assert.deepEqual(await afterRun({}), {
    state: 'verified',
    isFound: true,
    details: '',
    build: 'done',
    publish: 'done',
  });
  assert.equal((await afterRun({ run: { found: ['npm'] } })).state, 'existed');
  const later = await afterRun({ result: 'failure' });
  assert.equal(later.state, 'verified');
  assert.match(later.details, /a later step of the job has failed/);
});

test('a version that shows up later is waited for, but not forever', async () => {
  let calls = 0;
  const late = async (url) => (++calls < 3 ? notFound() : everything(url));
  const time = createTime();
  assert.equal((await afterRun({ fetchUrl: late, time })).state, 'verified');
  assert.deepEqual([calls, time.waits], [3, [15000, 15000]]);

  const forever = createTime();
  const { state, isFound } = await afterRun({ fetchUrl: nothing, time: forever });
  assert.deepEqual([state, isFound], ['pending', false]);
  assert.deepEqual(forever.waits, [15000, 15000, 15000, 15000]); // a minute
  const broken = await afterRun({ fetchUrl: async () => new Response(null, { status: 503 }) });
  assert.deepEqual([broken.state, broken.isFound], ['pending', null]);
  assert.match(broken.details, /HTTP 503/);
});

test('the last look is at the end of the time, and none comes after it', async () => {
  const looks = async (waitMs) => {
    const { now, pause } = createTime();
    const start = now();
    const times = [];
    const fetchUrl = async () => {
      times.push(now() - start);
      throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    };
    const found = await waitFor(channelOf('npm'), VERSION, { fetchUrl, waitMs, intervalMs: 10, now, pause });
    assert.deepEqual(found, { isFound: false, problem: 'ECONNRESET' });
    return times;
  };
  assert.deepEqual(await looks(0), [0]);
  assert.deepEqual(await looks(19), [0, 10]);
  assert.deepEqual(await looks(20), [0, 10, 20]);
});

test('a channel that is turned off is no problem, also when its package was built', async () => {
  const off = await afterRun({ vars: {}, published: 'skipped', fetchUrl: nothing });
  assert.deepEqual([off.state, off.build, off.publish], ['disabled', 'done', 'off']);
  assert.match(off.details, /PUBLISH_NPM is not "true"/);
  assert.equal((await afterRun({ vars: { PUBLISH_NPM: 'yes' }, result: 'skipped', published: '' })).build, 'off');
  assert.equal((await afterRun({ vars: {}, result: 'failure', published: 'skipped' })).state, 'failed');
});

test('a step that should have run is a problem if it did not, or has failed', async () => {
  const failed = await afterRun({ result: 'failure', published: 'failure', fetchUrl: nothing });
  assert.deepEqual([failed.state, failed.build, failed.publish], ['failed', 'done', 'failed']);
  const notBuilt = await afterRun({ result: 'failure', published: '', fetchUrl: nothing });
  assert.deepEqual([notBuilt.state, notBuilt.build, notBuilt.publish], ['failed', 'failed', 'not started']);
  for (const result of ['success', 'skipped', 'cancelled']) {
    const { state } = await afterRun({ result, published: 'skipped', fetchUrl: nothing });
    assert.equal(state, 'skipped', result);
    assert.ok(STATES[state].isProblem);
  }
});

test('a run without a new version skips everything on purpose', async () => {
  const { state } = await afterRun({ result: 'skipped', published: '', isNew: false });
  assert.equal(state, 'notNeeded');
  assert.ok(!STATES[state].isProblem);
});

test('a version can be looked for without a run', async () => {
  const check = (vars, fetchUrl) => inspect(channelOf('npm'), VERSION, { vars, run: null, fetchUrl, waitMs: 0 });
  assert.equal((await check({ PUBLISH_NPM: 'true' }, everything)).state, 'verified');
  assert.equal((await check({ PUBLISH_NPM: 'true' }, nothing)).state, 'missing');
  assert.equal((await check({}, nothing)).state, 'disabled');
  assert.equal((await check({}, everything)).state, 'verified');
});

test('the report has a row for each channel, and links to what is there', async () => {
  const run = { needs: { npm: { result: 'success', outputs: { published: 'success' } } }, isNew: true, found: [] };
  const vars = { PUBLISH_NPM: 'true' };
  const results = await Promise.all(
    CHANNELS.map(async (channel) => {
      const fetchUrl = channel.job === 'npm' ? nothing : everything;
      return { channel, ...(await inspect(channel, VERSION, { vars, run, fetchUrl, waitMs: 0 })) };
    })
  );
  const text = toMarkdown(VERSION, results, true);
  assert.equal(text.split('\n').filter((line) => line.startsWith('| ')).length, CHANNELS.length + 2);
  assert.match(text, /\| npm \| ⏳ Not visible yet \| Done \| Done \| Not found \|/);
  assert.match(text, /\| Docker images \| ❌ Skipped unexpectedly \| Not started \| Not started \| \[Available\]/);
  assert.match(text, /Run the workflow \*\*Check a release\*\*/);
});

test('every channel has a job in the workflow, whose publishing step can be told apart', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yaml', import.meta.url), 'utf8');
  const jobs = new Map(workflow.split(/\n {2}(?=[\w-]+:\n)/).map((text) => [text.split(':', 1)[0], text]));
  const [, needs] = /needs: \[ (.*) \]/.exec(jobs.get('report'));
  for (const { job, variable } of CHANNELS) {
    assert.ok(needs.split(', ').includes(job), job);
    assert.match(jobs.get(job), /published: \$\{\{ steps\.publish\.outcome \}\}/, job);
    assert.equal(jobs.get(job).split('id: publish\n').length, 2, job);
    if (variable) assert.ok(jobs.get(job).includes(`vars.${variable} == 'true'`), job);
  }
});

test('a wrong version is refused', () => {
  const script = fileURLToPath(new URL('release-report.mjs', import.meta.url));
  const { status, stderr } = spawnSync(process.execPath, [script, '--check', 'latest'], { encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stderr, /"latest" is not a version/);
});
