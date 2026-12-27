// Whole labels must look as they did before. After a change that is meant to be seen, look at the images that
// UPDATE_LABELS=1 node --test test/labels.test.js
// writes in core/, before you commit them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const { VirtualPrinter, defaults } = require('..');

const FOLDER = path.join(__dirname, 'labels');

async function print(zpl) {
  const printer = new VirtualPrinter({ ...defaults, density: '8', width: '4', height: '2', unit: '1' });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  await printer.receive(zpl);
  assert.equal(labels.length, 1);
  return Buffer.from(labels[0].image);
}

function countDifferences(a, b) {
  let count = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) count++;
  return count;
}

for (const file of fs.readdirSync(FOLDER).filter((name) => name.endsWith('.zpl'))) {
  test(`the label ${file} looks as before`, async () => {
    const reference = path.join(FOLDER, file.replace('.zpl', '.png'));
    const image = await print(fs.readFileSync(path.join(FOLDER, file), 'utf8'));
    if (process.env.UPDATE_LABELS) return fs.writeFileSync(reference, image);

    const [now, before] = [image, fs.readFileSync(reference)].map((data) => PNG.sync.read(data));
    assert.deepEqual([now.width, now.height], [before.width, before.height]);
    const dots = countDifferences(now.data, before.data);
    if (dots) fs.writeFileSync(reference.replace('.png', '.actual.png'), image);
    assert.equal(dots, 0, `${dots} dots differ. See ${file.replace('.zpl', '.actual.png')}`);
  });
}
