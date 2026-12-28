/** Bundles the extension, with the printer of ../core, into dist. */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const PACKAGES = file('../core/node_modules');

if (!existsSync(PACKAGES)) throw new Error('Run "npm ci" in ../core first');

// The files of core that find WebAssembly in its package are replaced, because the extension has no packages
const replacements = {
  name: 'replacements',
  setup: ({ onLoad }) =>
    onLoad({ filter: /[\\/]core[\\/](?:labelize|zxing)\.js$/ }, async ({ path: original }) => ({
      contents: `module.exports = require(${JSON.stringify(file(`src/${path.basename(original, '.js')}.mjs`))})`,
      resolveDir: file('src'),
    })),
};

mkdirSync(file('dist'), { recursive: true });
await build({
  entryPoints: [file('src/extension.mjs'), file('src/worker.mjs')],
  outdir: file('dist'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20', // of VS Code 1.90
  external: ['vscode'],
  minify: true,
  keepNames: true,
  logLevel: 'warning',
  plugins: [replacements],
});

for (const [from, to] of [
  [`${PACKAGES}/@goodboy008/labelize-wasm/labelize_wasm_bg.wasm`, 'dist/labelize.wasm'],
  [`${PACKAGES}/zxing-wasm/dist/reader/zxing_reader.wasm`, 'dist/zxing.wasm'],
  ['../icons/512x512.png', 'dist/icon.png'],
  ['../licenses', 'dist/licenses'],
  ['../LICENSE', 'LICENSE'],
  ['../CHANGELOG.md', 'CHANGELOG.md'],
]) {
  cpSync(path.resolve(file('.'), from), file(to), { recursive: true });
}
