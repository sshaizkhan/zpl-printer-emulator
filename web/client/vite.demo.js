import { cpSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const OUTPUT = file('demo/dist');
const ADDRESS = 'https://sshaizkhan.github.io/zpl-printer-emulator/';
const DESCRIPTION =
  'A virtual Zebra printer in your browser: view ZPL labels, design them, send commands such as ~HS, and simulate faults such as paper out. Nothing is uploaded.';

const replace = (find, name) => ({ find, replacement: file(`src/demo/${name}`) });
const installed = (name, main) => ({ find: name, replacement: file(`node_modules/${name}/${main}`) });

/** The online demo: the web app with the printers in a worker instead of a server. */
export default {
  base: '/zpl-printer-emulator/', // on GitHub Pages
  resolve: {
    alias: [
      replace(/^\.{1,2}\/(?:\.\.\/)*api$/, 'api.js'),
      replace(/^\.{1,2}\/(?:\.\.\/)*socket$/, 'socket.js'),
      replace(/^\.\/labelize$/, 'labelize.js'),
      replace(/^\.\.\/zxing$/, 'zxing.js'),
      replace(/^\.\/sync-inflate$/, 'sync-inflate.cjs'),
      replace(/^pngjs$/, 'png.js'),
      replace(/^(?:crypto|fs|net|path|zlib)$/, 'node.js'),
      installed('buffer', 'index.js'), // core/ would not find these
      installed('events', 'events.js'),
    ],
  },
  build: {
    outDir: OUTPUT,
    emptyOutDir: true,
    commonjsOptions: { include: [/node_modules/, /\/core\//, /\/web\/server\//, /\/src\/demo\//] },
  },
  worker: { format: 'es' },
  plugins: [
    {
      name: 'description', // for search engines, and for links to the demo
      transformIndexHtml: () => [
        { tag: 'meta', attrs: { name: 'description', content: DESCRIPTION } },
        { tag: 'link', attrs: { rel: 'canonical', href: ADDRESS } },
        { tag: 'meta', attrs: { property: 'og:title', content: 'ZPL Printer Emulator: online demo' } },
        { tag: 'meta', attrs: { property: 'og:description', content: DESCRIPTION } },
        { tag: 'meta', attrs: { property: 'og:url', content: ADDRESS } },
        { tag: 'meta', attrs: { property: 'og:image', content: `${ADDRESS}banner.png` } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
      ],
    },
    {
      name: 'licenses',
      closeBundle: () => cpSync(file('../../licenses'), path.join(OUTPUT, 'licenses'), { recursive: true }),
    },
  ],
};
