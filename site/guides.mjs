import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Marked } from 'marked';
import { escapeHtml } from './html.mjs';
import { BASE } from './layout.mjs';

const { render, defaults } = createRequire(import.meta.url)('../core');

const FOLDER = fileURLToPath(new URL('guides', import.meta.url));
const PAPER = { ...defaults, density: '8', width: '4', height: '2', unit: '1' };

/** A guide is Markdown after lines such as "title: ..." between two lines with --- */
function read(file) {
  const [, head, body] = /^---\n(.*?)\n---\n(.*)$/s.exec(readFileSync(path.join(FOLDER, file), 'utf8'));
  const values = Object.fromEntries(head.split('\n').map((line) => line.split(/: (.*)/s).slice(0, 2)));
  return { ...values, order: Number(values.order), slug: file.replace('.md', ''), body };
}

const slugOf = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const designerLink = (zpl) => `${BASE}#zpl=${encodeURIComponent(Buffer.from(zpl).toString('base64'))}`;

/** ZPL in a guide, with the label that it prints and a link to try it */
async function labelBlock(zpl, files) {
  const name = `${createHash('sha256').update(zpl).digest('hex').slice(0, 8)}.png`;
  files[`labels/${name}`] = await render(zpl, PAPER);
  return `<div class="label">
<pre><code>${escapeHtml(zpl)}</code></pre>
<figure><img src="${BASE}guides/labels/${name}" alt="The label that this ZPL prints" width="812" height="406">
<figcaption><a href="${escapeHtml(designerLink(zpl))}">Open it in the online demo</a></figcaption></figure>
</div>`;
}

async function toHtml(body, files) {
  const marked = new Marked({
    async: true,
    walkTokens: async (token) => {
      if (token.type === 'code' && token.lang === 'zpl') token.html = await labelBlock(token.text, files);
    },
    renderer: {
      code: ({ html }) => html ?? false,
      heading({ tokens, depth, text }) {
        return `<h${depth} id="${slugOf(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
    },
  });
  return marked.parse(body);
}

/** The guides as pages: { pages: [{ path, title, description, content }], files: { path: content } } */
export async function guidePages() {
  const guides = readdirSync(FOLDER)
    .filter((file) => file.endsWith('.md'))
    .map(read)
    .sort((a, b) => a.order - b.order);
  const files = {};
  const pages = await Promise.all(
    guides.map(async ({ slug, title, description, body }) => ({
      path: `guides/${slug}/`,
      title: `${title} · ZPL Printer Emulator`,
      description,
      content: `<h1>${escapeHtml(title)}</h1>\n${await toHtml(body, files)}
<h2>More guides</h2>
<ul>${guides
        .filter((other) => other.slug !== slug)
        .map((other) => `<li><a href="${BASE}guides/${other.slug}/">${escapeHtml(other.title)}</a></li>`)
        .join('')}</ul>`,
    }))
  );
  const list = {
    path: 'guides/',
    title: 'Guides: test ZPL label printing without a printer',
    description:
      'How to test what an application prints on Zebra printers: in GitHub Actions, with simulated faults, and with automated tests that read the barcodes.',
    content: `<h1>Test label printing without a printer</h1>
<p class="lead">These guides use ZPL Printer Emulator, a free virtual Zebra printer that runs on your own machine or in CI.</p>
<ul class="guides">${guides
      .map(
        ({ slug, title, description }) =>
          `<li><a href="${BASE}guides/${slug}/">${escapeHtml(title)}</a><p>${escapeHtml(description)}</p></li>`
      )
      .join('')}</ul>
<p>How close are the labels to those of a printer? See <a href="${BASE}accuracy/">rendering accuracy</a>.</p>`,
  };
  return { pages: [list, ...pages], files };
}
