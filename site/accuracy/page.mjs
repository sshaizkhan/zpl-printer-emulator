import { compare, compareBarcodes, NEAR, SMALL } from './compare.mjs';
import { printCases } from './cases.mjs';
import { NOTES, NOT_IN_LABELARY } from './notes.mjs';
import { readReference } from './references.mjs';
import { escapeHtml, inlineCode } from '../html.mjs';

const RESULTS = {
  same: { title: 'Looks the same', text: `Edges at most ${NEAR} dots (0.25 mm) apart, and nothing looks different` },
  small: { title: 'Looks a bit different', text: `Edges at most ${SMALL} dots (1 mm) apart` },
  different: { title: 'Looks different', text: `Edges more than ${SMALL} dots apart` },
  missing: { title: 'Not in Labelary', text: 'Labelary does not draw this command' },
  skipped: { title: 'Not compared', text: 'It prints the current time' },
};
const ORDER = ['same', 'small', 'different'];

// What the barcodes hold. This never counts as how a label looks, or the other way around.
const DATA = {
  equal: { title: 'Same data', text: 'The reader finds the same barcodes with the same data', color: 'same' },
  unsupported: { title: 'Data not compared', text: 'The reader does not know this kind of barcode' },
  unreadable: { title: 'Data partly compared', text: 'The reader misses a barcode on both labels' },
  missing: {
    title: 'Barcode missing',
    text: 'The reader finds a barcode only on one of the labels',
    color: 'different',
  },
  other: { title: 'Different data', text: 'The barcodes hold different data', color: 'different' },
};
const DATA_ORDER = Object.keys(DATA);

/** Compares the labels of a command. Its result and data are those of the label that differs most. */
export async function judgeCommand({ id, labels }, getReference = readReference) {
  if (!labels.length) return { result: 'skipped', labels: [] };
  const compared = [];
  for (const label of labels) {
    const reference = getReference(label);
    const barcodes = await compareBarcodes(label.image, reference, label.zpl);
    compared.push({ ...label, ...compare(label.image, reference), barcodes });
  }
  if (NOT_IN_LABELARY.includes(id)) return { result: 'missing', labels: compared };

  const result = ORDER[Math.max(...compared.map((label) => ORDER.indexOf(label.result)))];
  const data = DATA_ORDER[Math.max(...compared.map(({ barcodes }) => DATA_ORDER.indexOf(barcodes.result)))];
  const hasOtherData = data === 'other' || data === 'missing';
  if (result !== 'same' && !NOTES[id])
    throw new Error(`${id} looks different from Labelary now. Look at it, then explain it in site/accuracy/notes.mjs`);
  if (hasOtherData && !NOTES[id])
    throw new Error(`The barcodes of ${id} have other data than in Labelary. Explain it in site/accuracy/notes.mjs`);
  if (result === 'same' && !hasOtherData && NOTES[id])
    throw new Error(`${id} is the same as in Labelary now. Remove its note`);
  return { result, data, note: NOTES[id], labels: compared };
}

const badge = (result) => `<span class="result ${result}">${RESULTS[result].title}</span>`;
const dataBadge = (data) => (data ? `<span class="result ${DATA[data].color ?? ''}">${DATA[data].title}</span>` : '');

/** Such as "code128 PACK-42 (4 times)" */
function describeBarcodes(barcodes) {
  const counts = new Map();
  for (const [type, data] of barcodes) {
    const text = `${type} <code>${escapeHtml(JSON.stringify(data).slice(1, -1))}</code>`;
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts].map(([text, count]) => (count > 1 ? `${text} (${count} times)` : text)).join(', ') || 'nothing';
}

function describeData({ result, ours, theirs }) {
  if (!result) return '';
  const isEqual = result !== 'other' && result !== 'missing';
  const read = isEqual
    ? `Read from both: ${describeBarcodes(ours)}`
    : `Read from the emulator: ${describeBarcodes(ours)}. Read from Labelary: ${describeBarcodes(theirs)}`;
  return `<p class="data">${dataBadge(result)} ${read}</p>`;
}

const figure = (name, folder, caption, alt) =>
  `<figure><img src="${folder}/${name}.png" loading="lazy" alt="${escapeHtml(alt)}"><figcaption>${caption}</figcaption></figure>`;

const compareRow = ({ name, say, zpl, result, offset, barcodes }, command, isDrawn) => `
<li>
  <p>${inlineCode(say)}</p>
  <div class="compare">
    ${figure(name, 'emulator', 'Emulator', `${command} printed by the emulator`)}
    ${figure(name, 'labelary', 'Labelary', `${command} rendered by Labelary`)}
    ${figure(name, 'overlay', `Both${isDrawn ? `: edges ${offset} dots apart` : ''}`, `Both labels on top of each other`)}
  </div>
  ${isDrawn ? describeData(barcodes) : ''}
  <details><summary>ZPL</summary><pre><code>${escapeHtml(zpl)}</code></pre></details>
</li>`;

const commandSection = ({ id, command, name, result, data, note, labels }) => `
<details class="command" id="${id}">
  <summary><code>${escapeHtml(command)}</code> <span class="name">${escapeHtml(name)}</span>
  <span class="results">${badge(result)}${dataBadge(data)}</span>${
    note ? `<span class="note">${inlineCode(note)}</span>` : ''
  }</summary>
  <ol>${labels.map((label) => compareRow(label, command, result !== 'missing')).join('')}</ol>
</details>`;

/** The accuracy page: { html, files }, with the images in files as { path: content } */
export async function accuracyPage(version) {
  const groups = await printCases();
  for (const group of groups) {
    for (const command of group.commands) Object.assign(command, await judgeCommand(command));
  }
  const commands = groups.flatMap((group) => group.commands);
  const labels = commands.flatMap((command) => command.labels);
  const count = (result) => commands.filter((command) => command.result === result).length;
  const countData = (data) => commands.filter((command) => command.data === data).length;
  const compared = ORDER.reduce((sum, result) => sum + count(result), 0);

  const files = {};
  for (const label of labels) {
    files[`emulator/${label.name}.png`] = label.image;
    files[`labelary/${label.name}.png`] = readReference(label);
    files[`overlay/${label.name}.png`] = label.overlay;
  }

  const html = `
<h1>Rendering accuracy</h1>
<p class="lead">${count('same')} of ${compared} label commands look the same in ZPL Printer Emulator ${version} as in
<a href="https://labelary.com">Labelary</a>, the online ZPL viewer that many people check their labels with. The others
are listed with what is different. What the barcodes hold is compared separately.</p>

<h2>How the labels look</h2>
<table class="totals">
${Object.entries(RESULTS)
  .map(([id, { text }]) => `<tr><th>${badge(id)}</th><td class="number">${count(id)}</td><td>${text}</td></tr>`)
  .join('\n')}
</table>

<h2>What the barcodes hold</h2>
<table class="totals">
${Object.entries(DATA)
  .map(([id, { text }]) => `<tr><th>${dataBadge(id)}</th><td class="number">${countData(id)}</td><td>${text}</td></tr>`)
  .join('\n')}
</table>

<h2>How it is measured</h2>
<ul>
  <li>Both render the same ${labels.length} labels, at 203 dpi. They are those of the
    <a href="https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/examples.md">examples</a>, and of most
    barcodes also small ones, in all directions, placed with <code>^FO</code> and <code>^FT</code>, and justified to the
    right.</li>
  <li>A command has the result of its label that differs most.</li>
  <li>Labels can look the same although their barcodes hold different numbers. So all barcodes are also read from both
    images, with <a href="https://github.com/zxing-cpp/zxing-cpp">ZXing</a>, and their kind, data and number are
    compared. A barcode with the same data can have other bars, because there is more than one way to encode it.</li>
  <li>The page is made again with every change of the emulator. It cannot be published while a difference has no
    explanation.</li>
  <li><strong>Labelary is not a real printer either.</strong> The labels have not been compared with ones from a real
    printer. If yours prints something else, please
    <a href="https://github.com/sshaizkhan/zpl-printer-emulator/issues/new/choose">open an issue</a> with the ZPL and a
    photo. You can also
    <a href="https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/printer-comparison.md">print and measure
    our test labels</a>.</li>
</ul>

<h2 id="commands">All commands</h2>
<p>Open a command to see its labels. Where both images are on top of each other, <b class="ours">blue</b> is printed only by
the emulator, <b class="theirs">orange</b> only by Labelary, and gray by both.</p>
${groups
  .map(
    (group) => `<h3 id="${group.id}">${escapeHtml(group.title)}</h3>\n${group.commands.map(commandSection).join('\n')}`
  )
  .join('\n')}

<p class="fine">Labelary is a service of its own, and has nothing to do with this project. Its images are from its free API.</p>`;
  return { html, files, summary: { same: count('same'), compared } };
}
