const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

/**
 * Reads Labelize from its package. Resolves to its JavaScript half and the bytes of its WebAssembly.
 * The online demo has its own version of this file, in web/client/src/demo.
 */
async function readLabelize() {
  const folder = path.dirname(require.resolve('@goodboy008/labelize-wasm/init'));
  const labelize = await import(pathToFileURL(path.join(folder, 'labelize_wasm_bg.js')).href);
  return { labelize, wasm: fs.readFileSync(path.join(folder, 'labelize_wasm_bg.wasm')) };
}

module.exports = { readLabelize };
