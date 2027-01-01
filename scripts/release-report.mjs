// Tells where a release can be downloaded, as a table in Markdown:
//   node scripts/release-report.mjs --found <version>  prints which channels have it already, as JSON
//   node scripts/release-report.mjs --run <version>    reports what the jobs of the release workflow have done
//   node scripts/release-report.mjs --check <version>  only looks for the version, and publishes nothing
//
// It only reads what is public, and needs no login. Environment variables:
//   VARS           the variables of the repository as JSON. They turn the channels on.
//   NEEDS, FOUND   with --run: the results of the jobs as JSON, and what --found has printed before they started
//   IS_NEW         with --run: "true" if this run releases the version
//   GH_TOKEN       only for GitHub itself, which answers more often then
//   WAIT_SECONDS   how long to look for a version that was just published, because a registry can take a while
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const REPOSITORY = 'sshaizkhan/zpl-printer-emulator';
const EXTENSION = 'sshaizkhan.zpl-printer';
const CLIENT = 'zpl-printer-client';
const MCP_PACKAGE = 'zpl-printer-mcp';
const MCP_SERVER = 'io.github.sshaizkhan/zpl-printer-emulator';
const INTERVAL_MS = 15000;
const REQUEST_MS = 10000;

/** The answer as JSON, or null if there is none at this address. */
export async function getJson(url, options, fetchUrl) {
  const response = await fetchUrl(url, { signal: AbortSignal.timeout(REQUEST_MS), ...options });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function exists(url, options, fetchUrl) {
  const response = await fetchUrl(url, { method: 'HEAD', signal: AbortSignal.timeout(REQUEST_MS), ...options });
  if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
  return response.ok;
}

async function hasImages(tags, fetchUrl) {
  const scope = `repository:${REPOSITORY}:pull`;
  const { token } = await getJson(`https://ghcr.io/token?scope=${scope}`, {}, fetchUrl);
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json',
  };
  const urls = tags.map((tag) => `https://ghcr.io/v2/${REPOSITORY}/manifests/${tag}`);
  const found = await Promise.all(urls.map((url) => exists(url, { headers }, fetchUrl)));
  return found.every(Boolean);
}

async function isOnMarketplace(version, fetchUrl) {
  const body = { filters: [{ criteria: [{ filterType: 7, value: EXTENSION }] }], flags: 1 }; // by name, all versions
  const result = await getJson(
    'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json;api-version=3.0-preview.1' },
      body: JSON.stringify(body),
    },
    fetchUrl
  );
  const versions = result?.results?.[0]?.extensions?.[0]?.versions ?? [];
  return versions.some((found) => found.version === version);
}

/** Where the MCP Registry tells about a version of the server. */
export const mcpServerUrl = (version) =>
  `https://registry.modelcontextprotocol.io/v0.1/servers/${encodeURIComponent(MCP_SERVER)}/versions/${version}`;

const mavenFolder = (version) => `https://repo1.maven.org/maven2/io/github/sshaizkhan/${CLIENT}/${version}`;

/**
 * Where a release is published. job is that of release.yaml. variable is the one that turns it on. A channel without
 * one is always on. find() tells whether exactly this version is there.
 */
export const CHANNELS = [
  {
    name: 'GitHub release',
    job: 'release',
    link: (version) => `https://github.com/${REPOSITORY}/releases/tag/v${version}`,
    find: async (version, fetchUrl) => {
      const { GH_TOKEN } = process.env;
      const options = GH_TOKEN ? { headers: { Authorization: `Bearer ${GH_TOKEN}` } } : {};
      const url = `https://api.github.com/repos/${REPOSITORY}/releases/tags/v${version}`;
      return (await getJson(url, options, fetchUrl))?.draft === false;
    },
  },
  {
    name: 'Docker images',
    job: 'docker',
    link: () => `https://github.com/${REPOSITORY}/pkgs/container/zpl-printer-emulator`,
    find: (version, fetchUrl) => hasImages([version, `${version}-headless`], fetchUrl),
  },
  {
    name: 'npm',
    job: 'npm',
    variable: 'PUBLISH_NPM',
    link: (version) => `https://www.npmjs.com/package/${CLIENT}/v/${version}`,
    find: async (version, fetchUrl) =>
      (await getJson(`https://registry.npmjs.org/${CLIENT}/${version}`, {}, fetchUrl))?.version === version,
  },
  {
    name: 'PyPI',
    job: 'pypi',
    variable: 'PUBLISH_PYPI',
    link: (version) => `https://pypi.org/project/${CLIENT}/${version}/`,
    find: async (version, fetchUrl) =>
      (await getJson(`https://pypi.org/pypi/${CLIENT}/${version}/json`, {}, fetchUrl))?.info.version === version,
  },
  {
    name: 'Visual Studio Marketplace',
    job: 'extension',
    variable: 'PUBLISH_VSCODE',
    link: () => `https://marketplace.visualstudio.com/items?itemName=${EXTENSION}`,
    find: isOnMarketplace,
  },
  {
    name: 'Open VSX',
    job: 'open-vsx',
    variable: 'PUBLISH_OPEN_VSX',
    link: (version) => `https://open-vsx.org/extension/${EXTENSION.replace('.', '/')}/${version}`,
    find: async (version, fetchUrl) => {
      const url = `https://open-vsx.org/api/${EXTENSION.replace('.', '/')}/${version}`;
      return (await getJson(url, {}, fetchUrl))?.version === version;
    },
  },
  {
    name: 'Maven Central',
    job: 'maven',
    variable: 'PUBLISH_MAVEN',
    link: (version) => `https://central.sonatype.com/artifact/io.github.sshaizkhan/${CLIENT}/${version}`,
    find: (version, fetchUrl) => exists(`${mavenFolder(version)}/${CLIENT}-${version}.pom`, {}, fetchUrl),
  },
  {
    name: 'NuGet',
    job: 'nuget',
    variable: 'PUBLISH_NUGET',
    link: (version) => `https://www.nuget.org/packages/ZplPrinterClient/${version}`,
    find: async (version, fetchUrl) => {
      const index = await getJson('https://api.nuget.org/v3-flatcontainer/zplprinterclient/index.json', {}, fetchUrl);
      return index?.versions.includes(version) ?? false;
    },
  },
  {
    name: 'MCP server on npm',
    job: 'mcp-npm',
    variable: 'PUBLISH_MCP_NPM',
    link: (version) => `https://www.npmjs.com/package/${MCP_PACKAGE}/v/${version}`,
    find: async (version, fetchUrl) =>
      (await getJson(`https://registry.npmjs.org/${MCP_PACKAGE}/${version}`, {}, fetchUrl))?.version === version,
  },
  {
    name: 'MCP Registry',
    job: 'mcp-registry',
    variable: 'PUBLISH_MCP_REGISTRY',
    link: mcpServerUrl,
    find: async (version, fetchUrl) => (await getJson(mcpServerUrl(version), {}, fetchUrl))?.server.version === version,
  },
  {
    name: 'MCP server for Docker',
    job: 'mcp-docker',
    variable: 'PUBLISH_MCP_DOCKER',
    link: () => `https://github.com/${REPOSITORY}/pkgs/container/zpl-printer-emulator`,
    find: (version, fetchUrl) => hasImages([`${version}-mcp`], fetchUrl),
  },
];

/** What to say about a channel. The ones with isProblem need somebody to look at them. */
export const STATES = {
  verified: { text: '✅ Verified' },
  existed: { text: '✅ Already available' },
  disabled: { text: '➖ Disabled' },
  notNeeded: { text: '➖ Skipped on purpose' },
  pending: { text: '⏳ Not visible yet' },
  missing: { text: '❌ Not available', isProblem: true },
  skipped: { text: '❌ Skipped unexpectedly', isProblem: true },
  failed: { text: '❌ Failed', isProblem: true },
};

const isOn = ({ variable }, vars) => !variable || vars[variable] === 'true';

const RESULTS = { success: 'done', failure: 'failed', cancelled: 'cancelled', skipped: 'skipped' };
const describe = (result) => RESULTS[result] ?? 'not started';

// What the job has done: { build, publish }. publish is the outcome of its step that publishes.
function outcomesOf({ job }, needs) {
  const { result, outputs } = needs[job] ?? {};
  const publish = outputs?.published;
  // The step that publishes comes last, so everything before it has worked if it was started
  const build = ['success', 'failure'].includes(publish) ? 'success' : result;
  return { result, publish, build };
}

/**
 * Looks for a version until it is there, or the time is over. Resolves to { isFound, problem }: problem tells why the
 * last look got no answer. now and pause replace the time in tests.
 */
export async function waitFor(
  channel,
  version,
  { fetchUrl = fetch, waitMs = 0, intervalMs = INTERVAL_MS, now = Date.now, pause = sleep } = {}
) {
  const end = now() + waitMs;
  for (;;) {
    let problem;
    try {
      if (await channel.find(version, fetchUrl)) return { isFound: true };
    } catch (err) {
      problem = err.cause?.code ?? err.message;
    }
    if (now() + intervalMs > end) return { isFound: false, problem };
    await pause(intervalMs);
  }
}

/**
 * { state, details, build, publish, isFound } of one channel. run is null if only the version is looked for. isFound
 * is null if the channel has not answered.
 */
export async function inspect(channel, version, { vars, run, ...options }) {
  const { waitMs, ...once } = options;
  const look = (isExpected) => waitFor(channel, version, isExpected ? { ...once, waitMs } : once);
  const report = (state, { isFound, problem }, outcomes = {}, details = '') => {
    const notes = [details, problem && `No answer from the channel: ${problem}`];
    return { state, isFound: problem ? null : isFound, details: notes.filter(Boolean).join('. '), ...outcomes };
  };

  if (!run) {
    const found = await look(isOn(channel, vars));
    if (found.isFound) return report('verified', found);
    return isOn(channel, vars)
      ? report('missing', found)
      : report('disabled', found, {}, `${channel.variable} is not "true"`);
  }

  const { result, publish, build } = outcomesOf(channel, run.needs);
  const outcomes = { build: describe(build), publish: describe(publish) };
  if (!isOn(channel, vars)) {
    const outcome = { ...outcomes, publish: 'off', ...(!result || result === 'skipped' ? { build: 'off' } : {}) };
    const hasFailed = result === 'failure' || result === 'cancelled';
    return report(hasFailed ? 'failed' : 'disabled', await look(false), outcome, `${channel.variable} is not "true"`);
  }
  if (!run.isNew) return report('notNeeded', await look(false), {}, 'This version was released by an earlier run');
  if (publish === 'success') {
    const found = await look(true);
    const details = result === 'success' ? '' : 'It was published, but a later step of the job has failed';
    if (!found.isFound) return report('pending', found, outcomes, details);
    return report(run.found?.includes(channel.job) ? 'existed' : 'verified', found, outcomes, details);
  }
  const state = result === 'failure' ? 'failed' : 'skipped';
  return report(state, await look(false), outcomes);
}

const toRow = (cells) => `| ${cells.join(' | ')} |`;
const capitalize = (text) => text.replace(/^./, (character) => character.toUpperCase());

/** The report in Markdown. results are those of inspect(), in the order of CHANNELS. */
export function toMarkdown(version, results, isRun) {
  const columns = ['Channel', 'State', ...(isRun ? ['Build', 'Publish'] : []), `Version ${version}`, 'Details'];
  const rows = results.map(({ channel, state, build = '', publish = '', isFound, details }) => [
    channel.name,
    STATES[state].text,
    ...(isRun ? [capitalize(build), capitalize(publish)] : []),
    isFound ? `[Available](${channel.link(version)})` : isFound === false ? 'Not found' : 'Unknown',
    details,
  ]);
  const lines = [`## Release ${version}`, '', toRow(columns), toRow(columns.map(() => '---')), ...rows.map(toRow)];
  if (results.some(({ state }) => state === 'pending')) {
    lines.push('', 'A registry can take longer to show a version. Run the workflow **Check a release** later.');
  }
  return `${lines.join('\n')}\n`;
}

async function main([mode, given = '']) {
  const { VARS, NEEDS, FOUND, IS_NEW, WAIT_SECONDS, GITHUB_STEP_SUMMARY } = process.env;
  const version = given.replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${given}" is not a version such as 6.15.0`);
  if (mode === '--found') {
    const found = await Promise.all(CHANNELS.map((channel) => waitFor(channel, version)));
    console.log(JSON.stringify(CHANNELS.filter((_, i) => found[i].isFound).map(({ job }) => job)));
    return;
  }
  if (!['--run', '--check'].includes(mode)) throw new Error('Use --found, --run or --check, and a version');

  const run = mode === '--run' ? { needs: JSON.parse(NEEDS), found: JSON.parse(FOUND || '[]') } : null;
  if (run) run.isNew = IS_NEW === 'true';
  const options = { vars: JSON.parse(VARS || '{}'), run, waitMs: Number(WAIT_SECONDS ?? 0) * 1000 };
  const results = await Promise.all(
    CHANNELS.map(async (channel) => ({ channel, ...(await inspect(channel, version, options)) }))
  );
  const markdown = toMarkdown(version, results, !!run);
  console.log(markdown);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, markdown);
  for (const { channel, state, details } of results) {
    const { text, isProblem } = STATES[state];
    const message = `${channel.name}: ${text.replace(/^\S+ /, '')}${details && `. ${details}`}`;
    if (isProblem) console.log(`::error::${message}`);
    else if (state === 'pending') console.log(`::warning::${message}`);
  }
  if (results.some(({ state }) => STATES[state].isProblem)) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
