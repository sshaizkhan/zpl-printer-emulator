// Replaces core/zxing.js. The package does not export these files, hence their paths.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { prepareZXingModule, readBarcodes } from '../../core/node_modules/zxing-wasm/dist/es/reader/index.js';

export async function loadZxing() {
  const wasmBinary = readFileSync(path.join(__dirname, 'zxing.wasm'));
  await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
  return readBarcodes;
}
