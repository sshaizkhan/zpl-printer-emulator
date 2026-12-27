import { compare, NEAR, SMALL } from './compare.mjs';
import { printCases } from './cases.mjs';
import { NOTES, NOT_IN_LABELARY } from './notes.mjs';
import { readReference } from './references.mjs';
import { escapeHtml, inlineCode } from '../html.mjs';

const RESULTS = {
  same: { title: 'Same', text: `Edges at most ${NEAR} dots (0.25 mm) apart, and nothing looks different` },
  small: { title: 'Small differences', text: `Edges at most ${SMALL} dots (1 mm) apart` },
  different: { title: 'Different', text: `Edges more than ${SMALL} dots apart` },
  missing: { title: 'Not in Labelary', text: 'Labelary does not draw this command' },
  skipped: { title: 'Not compared', text: 'It prints the current time' },
};
const ORDER = ['same', 'small', 'different'];

/** Compares the labels of a command. Its result is that of the label that differs most. */
export function judgeCommand({ id, labels }, getReference = readReference) {
  const compared = labels.map((label) => ({ ...label, ...compare(label.image, getReference(label)) }));
  if (!labels.length) return { result: 'skipped', labels: [] };
  if (NOT_IN_LABELARY.includes(id)) return { result: 'missing', labels: compared };

  const result = ORDER[Math.max(...compared.map((label) => ORDER.indexOf(label.result)))];
  if (result !== 'same' && !NOTES[id])
    throw new Error(`${id} looks different from Labelary now. Look at it, then explain it in site/accuracy/notes.mjs`);
  if (result === 'same' && NOTES[id]) throw new Error(`${id} is the same as in Labelary now. Remove its note`);
  return { result, note: NOTES[id], labels: compared };
}

const badge = (result) => `<span class="result ${result}">${RESULTS[result].title}</span>`;

const figure = (name, folder, caption, alt) =>
  `<figure><img src="${folder}/${name}.png" loading="lazy" alt="${escapeHtml(alt)}"><figcaption>${caption}</figcaption></figure>`;

const compareRow = ({ name, say, zpl, result, offset }, command) => `
<li>
  <p>${inlineCode(say)}</p>
  <div class="compare">
    ${figure(name, 'emulator', 'Emulator', `${command} printed by the emulator`)}
    ${figure(name, 'labelary', 'Labelary', `${command} rendered by Labelary`)}
    ${figure(name, 'overlay', `Both${result === 'missing' ? '' : `: edges ${offset} dots apart`}`, `Both labels on top of each other`)}
  </div>
  <details><summary>ZPL</summary><pre><code>${escapeHtml(zpl)}</code></pre></details>
</li>`;

const commandSection = ({ id, command, name, result, note, labels }) => `
<details class="command" id="${id}">
  <summary><code>${escapeHtml(command)}</code> <span class="name">${escapeHtml(name)}</span> ${badge(result)}${
    note ? `<span class="note">${inlineCode(note)}</span>` : ''
  }</summary>
  <ol>${labels.map((label) => compareRow(label, command)).join('')}</ol>
</details>`;

/** The accuracy page: { html, files }, with the images in files as { path: content } */
export async function accuracyPage(version) {
  const groups = (await printCases()).map((group) => ({
    ...group,
    commands: group.commands.map((command) => ({ ...command, ...judgeCommand(command) })),
  }));
  const commands = groups.flatMap((group) => group.commands);
  const labels = commands.flatMap((command) => command.labels);
  const count = (result) => commands.filter((command) => command.result === result).length;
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
are listed with what is different.</p>

<table class="totals">
${Object.entries(RESULTS)
  .map(([id, { text }]) => `<tr><th>${badge(id)}</th><td class="number">${count(id)}</td><td>${text}</td></tr>`)
  .join('\n')}
</table>

<h2>How it is measured</h2>
<ul>
  <li>Both render the same ${labels.length} labels, at 203 dpi. They are those of the
    <a href="https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/examples.md">examples</a>, and of most
    barcodes also small ones, in all directions, placed with <code>^FO</code> and <code>^FT</code>, and justified to the
    right.</li>
  <li>A command has the result of its label that differs most.</li>
  <li>The page is made again with every change of the emulator. It cannot be published while a difference has no
    explanation.</li>
  <li><strong>Labelary is not a real printer either.</strong> The labels have not been compared with ones from a real
    printer. If yours prints something else, please
    <a href="https://github.com/sshaizkhan/zpl-printer-emulator/issues/new/choose">open an issue</a> with the ZPL and a
    photo.</li>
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
