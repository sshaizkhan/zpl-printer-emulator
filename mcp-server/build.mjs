/** Bundles the server, with the printer of ../core, into dist. */
import { chmodSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const PACKAGES = file('../core/node_modules');

/** The files of core that find WebAssembly in its package are replaced, because the bundle has no packages. */
const replaceLoaders = ({ onLoad }) =>
  onLoad({ filter: /[\\/]core[\\/](?:labelize|zxing)\.js$/ }, ({ path: original }) => ({
    contents: `module.exports = require(${JSON.stringify(file(`src/${path.basename(original, '.js')}.mjs`))})`,
    resolveDir: file('src'),
  }));

/**
 * outdir: where to. tools: the file to use in place of src/tools/index.mjs, for the tests.
 * Resolves to the files that are in the bundle.
 */
export async function bundle(outdir, tools = file('src/tools/index.mjs')) {
  if (!existsSync(PACKAGES)) throw new Error('Run "npm ci" in ../core first');
  const replaceTools = ({ onResolve }) => onResolve({ filter: /^\.\/tools\/index\.mjs$/ }, () => ({ path: tools }));
  const { metafile } = await build({
    metafile: true,
    entryPoints: [file('src/index.mjs'), file('src/worker.mjs')],
    outdir,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    minify: true,
    keepNames: true,
    logLevel: 'warning',
    plugins: [
      { name: 'loaders', setup: replaceLoaders },
      { name: 'tools', setup: replaceTools },
    ],
  });
  for (const [from, to] of [
    [`${PACKAGES}/@goodboy008/labelize-wasm/labelize_wasm_bg.wasm`, 'labelize.wasm'],
    [`${PACKAGES}/zxing-wasm/dist/reader/zxing_reader.wasm`, 'zxing.wasm'],
  ]) {
    cpSync(from, path.join(outdir, to));
  }
  return Object.keys(metafile.inputs).map((name) => path.resolve(name));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(file('dist'), { recursive: true });
  await bundle(file('dist'));
  chmodSync(file('dist/index.js'), 0o755);
  cpSync(file('../LICENSE'), file('dist/LICENSE'));
  cpSync(file('../licenses'), file('dist/licenses'), { recursive: true });
}
