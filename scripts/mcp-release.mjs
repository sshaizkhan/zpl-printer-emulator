// Publishes the MCP server, in two steps that can each be run again:
//   node scripts/mcp-release.mjs --npm <tarball>          npm
//   node scripts/mcp-release.mjs --registry <publisher>   the MCP Registry, which only has a link to the npm package
//
// Without --publish at the end, it only reads, and tells what it would do. A version that is there already is compared
// with this one and not published again. <publisher> is the tool from scripts/install-mcp-publisher.sh.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { getJson, mcpServerUrl, waitFor } from './release-report.mjs';

const FOLDER = new URL('../mcp-server/', import.meta.url);
const WAIT_MS = 600000;

const read = (file) => JSON.parse(readFileSync(new URL(file, FOLDER), 'utf8'));

/** What does not fit together in the package.json and the server.json of the server, and the version of the emulator. */
export function findProblems(pkg, manifest, version) {
  const [published, ...others] = manifest.packages ?? [];
  const pairs = [
    ['version in package.json', pkg.version, version],
    ['version in server.json', manifest.version, version],
    ['version of the package in server.json', published?.version, version],
    ['mcpName in package.json', pkg.mcpName, manifest.name],
    ['identifier in server.json', published?.identifier, pkg.name],
    ['bin in package.json', Object.keys(pkg.bin ?? {}).join(), pkg.name], // npx starts it by this name
    ['registryType in server.json', published?.registryType, 'npm'],
    ['transport in server.json', published?.transport?.type, 'stdio'],
    ['repository in package.json', pkg.repository?.url, `git+${manifest.repository?.url}.git`],
    ['directory in package.json', pkg.repository?.directory, manifest.repository?.subfolder],
    ['number of other packages in server.json', others.length, 0],
  ];
  return pairs
    .filter(([, found, expected]) => found !== expected)
    .map(([name, found, expected]) => `The ${name} is ${found}, not ${expected}`);
}

const findPackage = ({ name, version }, fetchUrl) =>
  getJson(`https://registry.npmjs.org/${name}/${version}`, {}, fetchUrl);

function checkPackage(found, pkg) {
  for (const key of ['name', 'version', 'mcpName']) {
    if (found[key] !== pkg[key]) throw new Error(`The package on npm has the ${key} ${found[key]}, not ${pkg[key]}`);
  }
}

// The files are compared, and not how they are compressed, which can differ with the version of Node.js
async function checkContents({ dist }, tarball, fetchUrl) {
  const response = await fetchUrl(dist.tarball);
  if (!response.ok) throw new Error(`npm has not sent the package: HTTP ${response.status}`);
  const published = gunzipSync(Buffer.from(await response.arrayBuffer()));
  if (!published.equals(gunzipSync(tarball))) throw new Error('The package on npm has other files than this one');
}

// Waits until look() resolves to something
async function waitUntil(look, missing, options) {
  let found;
  const find = async () => (found = await look());
  const { isFound, problem } = await waitFor({ find }, '', { waitMs: WAIT_MS, ...options });
  if (!isFound) throw new Error([missing, problem].filter(Boolean).join(': '));
  return found;
}

/**
 * Publishes the tarball with publish(), unless this version is on npm, and makes sure that npm has exactly this one.
 * Resolves to what was done. Without publish, it only looks.
 */
export async function releaseNpm({ pkg, tarball, publish, fetchUrl = fetch, ...time }) {
  const name = `${pkg.name}@${pkg.version}`;
  const existing = await findPackage(pkg, fetchUrl);
  if (!existing && !publish) return `${name} is not on npm, and would be published there`;
  if (!existing) await publish();
  const look = () => findPackage(pkg, fetchUrl);
  const found = existing ?? (await waitUntil(look, `${name} is not visible on npm`, time));
  checkPackage(found, pkg);
  await checkContents(found, tarball, fetchUrl);
  return existing ? `${name} is on npm already, with the same files` : `${name} was published on npm`;
}

function checkServer({ server }, manifest) {
  for (const key of ['name', 'version', 'packages']) {
    if (!isDeepStrictEqual(server[key], manifest[key]))
      throw new Error(`The MCP Registry has other data under "${key}"`);
  }
}

/**
 * Publishes the manifest with publish(), unless this version is in the MCP Registry. npm must have the package before.
 * Resolves to what was done. Without publish, it only looks.
 */
export async function releaseServer({ pkg, manifest, publish, fetchUrl = fetch, ...time }) {
  const name = `${manifest.name} ${manifest.version}`;
  const look = () => getJson(mcpServerUrl(manifest.version), {}, fetchUrl);
  const onNpm = await findPackage(pkg, fetchUrl);
  if (onNpm) checkPackage(onNpm, pkg);
  else if (publish) throw new Error(`${pkg.name}@${pkg.version} is not on npm, so the MCP Registry cannot have it`);
  const existing = await look();
  if (!existing && !publish) return `${name} is not in the MCP Registry, and would be published there after npm`;
  if (!existing) await publish();
  checkServer(existing ?? (await waitUntil(look, `${name} is not visible in the MCP Registry`, time)), manifest);
  return existing ? `${name} is in the MCP Registry already` : `${name} was published in the MCP Registry`;
}

async function main([mode, file, option]) {
  if (!['--npm', '--registry'].includes(mode) || !file || ![undefined, '--publish'].includes(option)) {
    throw new Error('Use --npm <tarball> or --registry <publisher>, and --publish to publish it');
  }
  const pkg = read('package.json');
  const manifest = read('server.json');
  const problems = findProblems(pkg, manifest, read('../package.json').version);
  if (problems.length) throw new Error(problems.join('\n'));

  const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' });
  const serverFile = fileURLToPath(new URL('server.json', FOLDER));
  if (mode === '--registry') run(file, 'validate', '--offline', serverFile);
  const publishOnNpm = () => run('npm', 'publish', path.resolve(file));
  const publishServer = () => {
    run(file, 'login', 'github-oidc');
    run(file, 'publish', serverFile);
  };
  const release = () =>
    mode === '--npm'
      ? releaseNpm({ pkg, tarball: readFileSync(file), publish: option && publishOnNpm })
      : releaseServer({ pkg, manifest, publish: option && publishServer });
  const result = await release().catch((err) => {
    if (option) throw err;
    console.log(`::warning::${err.message}`); // nothing is published, so a registry that is down is no failure
    return err.message;
  });
  const line = option ? result : `Dry run: ${result}`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
