import { cpSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const OUTPUT = file('demo/dist');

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
      name: 'licenses',
      closeBundle: () => cpSync(file('../../licenses'), path.join(OUTPUT, 'licenses'), { recursive: true }),
    },
  ],
};
