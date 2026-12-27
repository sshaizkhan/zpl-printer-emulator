// Replaces core/zxing.js in the online demo. The package does not export this path, hence the folder.
import { prepareZXingModule, readBarcodes } from '@core/node_modules/zxing-wasm/dist/es/reader/index.js';
import wasmUrl from '@core/node_modules/zxing-wasm/dist/reader/zxing_reader.wasm?url';

export async function loadZxing() {
  await prepareZXingModule({ overrides: { locateFile: () => wasmUrl }, fireImmediately: true });
  return readBarcodes;
}
