/**
 * Writes docs/examples.md and docs/examples from the examples of the web app, and records their videos.
 *
 *   node scripts/examples.mjs             write the pages
 *   node scripts/examples.mjs --check     only check that the pages are up to date
 *   node scripts/examples.mjs --record    record all videos, or only those with the given IDs
 *
 * Recording needs a build of the web client, ffmpeg and Playwright (npm install --no-save playwright).
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { EXAMPLES, GROUPS } from '../web/client/src/examples/index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VIDEOS = path.join(ROOT, 'docs/images/examples');
const RECORDERS = 4; // printers that are recorded at the same time
const VIEWPORT = { width: 920, height: 894 };

const NOTE = '<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->';

/** The pages of the documentation: { path: content } */
function pages() {
  const index = [
    NOTE,
    '# Examples',
    '',
    'Every command, shown on the virtual printer, with a video of each. The same examples are in the web app under **Examples**, where you can change the ZPL and run it yourself.',
    '',
    '| Group | Commands |',
    '|---|---|',
    ...GROUPS.map(({ id, title, examples }) => {
      const links = examples.map((example) => `[\`${example.command}\`](examples/${id}.md#${example.id})`);
      return `| [${title}](examples/${id}.md) | ${links.join(' ')} |`;
    }),
  ];
  const result = { 'docs/examples.md': index };
  for (const { id, title, examples } of GROUPS) {
    result[`docs/examples/${id}.md`] = [
      NOTE,
      `# ${title}`,
      '',
      `[All examples](../examples.md)`,
      '',
      ...examples.map((example) => `- [\`${example.command}\` ${example.name}](#${example.id})`),
      ...examples.flatMap(describe),
    ];
  }
  return Object.fromEntries(Object.entries(result).map(([file, lines]) => [file, `${lines.join('\n')}\n`]));
}

const describe = ({ id, command, name, format, summary, when, zpl, parts, steps }) => [
  '',
  `<a id="${id}"></a>`,
  '',
  `## \`${command}\` ${name}`,
  '',
  summary,
  when,
  '',
  `![Video: ${steps.map(({ say }) => say.replaceAll('`', '')).join(' ')}](../images/examples/${id}.webp)`,
  '',
  '```zpl',
  zpl.trimEnd(),
  '```',
  '',
  ...(format ? [`Format: \`${format}\``, ''] : []),
  '| Part | Meaning |',
  '|---|---|',
  ...Object.values(parts).map((part) => `| ${escapeCell(part.name)} | ${escapeCell(part.text)} |`),
];

// Outside of `code`, Markdown needs a backslash before these characters. A | ends a cell even inside of it.
const escapeCell = (text) =>
  text
    .split('`')
    .map((part, i) => (i % 2 ? part : part.replace(/[\\*_]/g, '\\$&')))
    .join('`')
    .replaceAll('|', '\\|');

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

async function startServer(folder) {
  const port = await freePort();
  const server = spawn(process.execPath, ['index.js'], {
    cwd: path.join(ROOT, 'web/server'),
    env: { ...process.env, PORT: port, CONFIG_DIR: folder, PASSWORD: '' },
    stdio: 'ignore',
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${url}/api/config`).catch(() => null)) return { server, url };
    await sleep(100);
  }
  throw new Error(`The server did not start on port ${port}`);
}

async function record(browser, url, id, folder) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1.25, colorScheme: 'light' });
  const tab = await context.newPage();
  const problems = [];
  tab.on('pageerror', (error) => problems.push(error.message));
  await tab.goto(`${url}/#examples/${id}`);
  const watch = tab.getByRole('button', { name: 'Watch' });
  await watch.waitFor();
  await tab.evaluate('document.fonts.ready.then(() => true)');
  const clip = await tab.locator('.example').boundingBox();

  const frames = []; // { file, time }, only those that differ from the one before
  let last = '';
  const started = performance.now();
  let clicked = false;
  for (;;) {
    if (problems.length) throw new Error(`${id}: ${problems.join(', ')}`);
    const time = performance.now() - started;
    const image = await tab.screenshot({ clip });
    const hash = createHash('md5').update(image).digest('hex');
    if (hash !== last) {
      const file = path.join(folder, `${id}-${frames.length}.png`);
      writeFileSync(file, image);
      frames.push({ file, time });
      last = hash;
    }
    if (!clicked && time > 2000) {
      await watch.click();
      await tab.mouse.move(0, 0);
      clicked = true;
    } else if (clicked && time > 5000 && (await watch.count())) {
      break;
    }
  }
  const end = performance.now() - started;
  await context.close();
  frames.pop(); // the last one shows the beginning again

  const list = frames.map(({ file, time }, i) => {
    const seconds = ((frames[i + 1]?.time ?? end) - time) / 1000;
    return `file '${file}'\nduration ${seconds.toFixed(3)}`;
  });
  const listFile = path.join(folder, `${id}.txt`);
  writeFileSync(listFile, `${list.join('\n')}\nfile '${frames.at(-1).file}'\n`);
  const video = path.join(VIDEOS, `${id}.webp`);
  const input = ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile];
  const codec = ['-fps_mode', 'vfr', '-c:v', 'libwebp_anim', '-lossless', '1', '-loop', '0'];
  execFileSync('ffmpeg', [...input, ...codec, video]);
  const size = Math.round(statSync(video).size / 1024);
  console.log(`${id}: ${Math.round(end / 1000)} s, ${frames.length} frames, ${size} KB`);
}

async function recordAll(ids) {
  const unknown = ids.filter((id) => !EXAMPLES.some((example) => example.id === id));
  if (unknown.length) throw new Error(`There is no example ${unknown.join(', ')}`);
  const waiting = ids.length ? [...ids] : EXAMPLES.map(({ id }) => id);

  // require also finds a Playwright that is installed globally
  const { chromium } = createRequire(import.meta.url)('playwright');
  const folder = mkdtempSync(path.join(tmpdir(), 'examples-'));
  mkdirSync(VIDEOS, { recursive: true });
  const browser = await chromium.launch();
  const recorder = async (_, i) => {
    const config = path.join(folder, `config-${i}`);
    mkdirSync(config);
    const { server, url } = await startServer(config);
    try {
      await fetch(`${url}/api/tcp/stop`, { method: 'POST' });
      await fetch(`${url}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: String(await freePort()) }),
      });
      await fetch(`${url}/api/tcp/start`, { method: 'POST' });
      while (waiting.length) await record(browser, url, waiting.shift(), folder);
    } finally {
      server.kill();
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(RECORDERS, waiting.length) }, recorder));
  } finally {
    await browser.close();
    rmSync(folder, { recursive: true });
  }
}

const [mode, ...ids] = process.argv.slice(2);
if (mode === '--record') {
  await recordAll(ids);
} else if (mode === '--check') {
  const missing = EXAMPLES.filter(({ id }) => !existsSync(path.join(VIDEOS, `${id}.webp`)));
  const problems = missing.map(({ id }) => `There is no video of ${id}. Run node scripts/examples.mjs --record ${id}`);
  for (const [file, content] of Object.entries(pages())) {
    const current = existsSync(path.join(ROOT, file)) && readFileSync(path.join(ROOT, file), 'utf8');
    if (current !== content) problems.push(`${file} is out of date. Run node scripts/examples.mjs`);
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
  }
} else {
  mkdirSync(path.join(ROOT, 'docs/examples'), { recursive: true });
  for (const [file, content] of Object.entries(pages())) writeFileSync(path.join(ROOT, file), content);
}
