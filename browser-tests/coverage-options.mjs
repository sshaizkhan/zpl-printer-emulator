import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const FOLDER = path.join(ROOT, 'coverage');

const FOLDERS = ['action', 'core', 'desktop', 'js-client', 'web/server'];
const isOurs = (file) =>
  /\.(js|jsx|mjs)$/.test(file) &&
  !/(^|\/)(node_modules|vendor|test|browser-tests|scripts)\/|\.test\.js$/.test(file) &&
  // Only runs in the online demo and in Electron, where the scripts/smoke-*.js test it
  !/^web\/client\/src\/demo\/|^desktop\/(main|preload)\.js$/.test(file) &&
  existsSync(path.join(ROOT, file));

/** The path in this repository. Source maps have paths from the folder with the web client. */
function placeOf(filePath) {
  const file = filePath.replaceAll('\\', '/').replace(/^(\.\.?\/)+/, '');
  const root = ROOT.replaceAll('\\', '/');
  const inRoot = file.includes(root.slice(1)) ? file.slice(file.indexOf(root.slice(1)) + root.length - 1) : file;
  return inRoot.replace(/^src\//, 'web/client/src/');
}

/** For monocart-coverage-reports, which merges what was measured in Node.js and in browsers. */
export default {
  name: 'ZPL Printer Emulator',
  outputDir: FOLDER,
  logging: 'error',
  clean: false,
  baseDir: ROOT,
  reports: ['v8', 'lcovonly'],
  entryFilter: ({ url }) => /^http/.test(url) || isOurs(placeOf(url.replace(/^file:\/\//, ''))),
  sourceFilter: (file) => isOurs(placeOf(file)),
  sourcePath: placeOf,
  // Some tests have stopped the server that the page came from, so its source maps are read from the folder
  sourceMapResolver: (url, resolve) =>
    /^http/.test(url)
      ? readFileSync(path.join(process.env.CLIENT_FOLDER, new URL(url).pathname), 'utf8')
      : resolve(url),
  all: { dir: FOLDERS.map((folder) => path.join(ROOT, folder)), filter: (file) => isOurs(path.relative(ROOT, file)) },
};
