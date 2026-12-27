/**
 * Adds the guides and the accuracy page to the online demo in web/client/demo/dist.
 * Run it after `npm run build:demo` in web/client.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { accuracyPage } from './accuracy/page.mjs';
import { guidePages } from './guides.mjs';
import { BASE, layout, ORIGIN } from './layout.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUTPUT = path.join(ROOT, 'web/client/demo/dist');
// Proves to Google Search Console who owns the website. It has to stay there.
const GOOGLE_FILE = 'googled92952b702d75042.html';
const FONTS = path.join(ROOT, 'web/client/node_modules/@fontsource-variable');

function write(file, content) {
  const target = path.join(OUTPUT, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}

if (!existsSync(path.join(OUTPUT, 'index.html'))) throw new Error('Build the online demo first');
const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const [guides, accuracy] = await Promise.all([guidePages(), accuracyPage(version)]);
const pages = [
  ...guides.pages,
  {
    path: 'accuracy/',
    title: 'ZPL rendering accuracy, compared with Labelary · ZPL Printer Emulator',
    description: `Every ZPL label command of ZPL Printer Emulator beside the same label from Labelary: ${accuracy.summary.same} of ${accuracy.summary.compared} look the same, and the differences of the others are explained.`,
    content: accuracy.html,
  },
];
for (const page of pages) write(`${page.path}index.html`, layout(page));
for (const [file, content] of Object.entries(guides.files)) write(`guides/${file}`, content);
for (const [file, content] of Object.entries(accuracy.files)) write(`accuracy/${file}`, content);

const addresses = ['', ...pages.map((page) => page.path)].map(
  (page) => `<url><loc>${ORIGIN}${BASE}${page}</loc></url>`
);
write(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${addresses.join('\n')}\n</urlset>\n`
);
write(GOOGLE_FILE, `google-site-verification: ${GOOGLE_FILE}`);
cpSync(path.join(ROOT, 'site/site.css'), path.join(OUTPUT, 'site.css'));
cpSync(path.join(ROOT, 'docs/images/banner.png'), path.join(OUTPUT, 'banner.png'));
for (const font of ['geist', 'geist-mono'])
  cpSync(
    path.join(FONTS, font, 'files', `${font}-latin-wght-normal.woff2`),
    path.join(OUTPUT, 'fonts', `${font}.woff2`)
  );

console.log(
  `${pages.length} pages. ${accuracy.summary.same} of ${accuracy.summary.compared} commands look like in Labelary`
);
