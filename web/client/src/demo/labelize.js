// Replaces core/labelize.js in the online demo. The package does not export these files, hence their paths.
import * as labelize from '@core/node_modules/@goodboy008/labelize-wasm/labelize_wasm_bg.js';
import wasmUrl from '@core/node_modules/@goodboy008/labelize-wasm/labelize_wasm_bg.wasm?url';

export async function readLabelize() {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`The renderer could not be loaded (${response.status})`);
  return { labelize, wasm: await response.arrayBuffer() };
}
