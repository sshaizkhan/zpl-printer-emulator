// Replaces core/zxing.js in the online demo. The package does not export these files, hence their paths.
import { prepareZXingModule, readBarcodes } from '@core/node_modules/zxing-wasm/dist/es/reader/index.js';
import wasmUrl from '@core/node_modules/zxing-wasm/dist/reader/zxing_reader.wasm?url';

export async function loadZxing() {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`The barcode reader could not be loaded (${response.status})`);
  const wasmBinary = await response.arrayBuffer();
  await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
  return readBarcodes;
}
