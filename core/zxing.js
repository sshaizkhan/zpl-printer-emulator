const fs = require('fs');
const { prepareZXingModule, readBarcodes } = require('zxing-wasm/reader');

/**
 * Loads ZXing, which reads barcodes. Resolves to its function readBarcodes.
 * The online demo has its own version of this file, in web/client/src/demo.
 */
async function loadZxing() {
  const wasmBinary = fs.readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
  return readBarcodes;
}

module.exports = { loadZxing };
