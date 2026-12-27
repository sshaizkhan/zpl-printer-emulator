/**
 * The same labels as Labelary renders them.
 *
 *   node site/accuracy/references.mjs           get the missing ones, and delete those that are not used any more
 *   node site/accuracy/references.mjs --all     get all of them again
 *
 * The labels in the examples are sent to https://api.labelary.com, which is free for any use.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { printCases } from './cases.mjs';

const FOLDER = fileURLToPath(new URL('references', import.meta.url));
const REQUEST_EVERY = 500; // ms. Labelary allows 3 requests per second.

const fileOf = ({ name }) => path.join(FOLDER, `${name}.png`);

export function readReference(label) {
  try {
    return readFileSync(fileOf(label));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    throw new Error(`There is no reference for ${label.name}. Run: node site/accuracy/references.mjs`);
  }
}

async function renderWithLabelary({ zpl }, { density, width, height }) {
  const response = await fetch(`https://api.labelary.com/v1/printers/${density}dpmm/labels/${width}x${height}/0/`, {
    method: 'POST',
    body: zpl,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'image/png' },
  });
  if (!response.ok) throw new Error(`Labelary answered ${response.status}: ${await response.text()}`);
  return Buffer.from(await response.arrayBuffer());
}

async function update(all) {
  mkdirSync(FOLDER, { recursive: true });
  const labels = (await printCases()).flatMap(({ commands }) =>
    commands.flatMap(({ paper, labels }) => labels.map((label) => ({ ...label, paper })))
  );
  const saved = new Set(readdirSync(FOLDER));
  const wanted = new Set(labels.map((label) => path.basename(fileOf(label))));
  for (const file of saved) if (!wanted.has(file)) rmSync(path.join(FOLDER, file));

  const missing = labels.filter((label) => all || !saved.has(path.basename(fileOf(label))));
  for (const label of missing) {
    const [image] = await Promise.all([renderWithLabelary(label, label.paper), sleep(REQUEST_EVERY)]);
    writeFileSync(fileOf(label), image);
  }
  console.log(`${missing.length} of ${labels.length} references were rendered by Labelary`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await update(process.argv.includes('--all'));
  process.exit(); // the printers would keep it running
}
