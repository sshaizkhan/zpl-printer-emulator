// Replaces core/labelize.js. The package does not export these files, hence their paths.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as labelize from '../../core/node_modules/@goodboy008/labelize-wasm/labelize_wasm_bg.js';

export async function readLabelize() {
  return { labelize, wasm: readFileSync(path.join(__dirname, 'labelize.wasm')) };
}
