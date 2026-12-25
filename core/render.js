/**
 * Turns ZPL into PNG or PDF. Labels are rendered on this machine by Labelize
 * (WebAssembly), or by a Labelary server when a base URL for one is given.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const DPI = { 6: 152, 8: 203, 12: 300, 24: 600 };
const MAX_LABELARY_WIDTH = 15; // inches

const dpi = (density) => DPI[density] || density * 25.4;

// Label size in inches
function labelSize({ width, height, unit }) {
  const perInch = { 1: 1, 2: 2.54, 3: 25.4 }[unit] || 96.5;
  const inches = (value) => Math.round((parseFloat(value) * 1000) / perInch) / 1000;
  return { width: inches(width), height: inches(height) };
}

let engine;
// Loads the engine by hand instead of importing the package, so that a fresh copy can
// replace one that crashed. Not for an Electron page: import() crashes there.
function loadLabelize() {
  engine ??= (async () => {
    const folder = path.dirname(require.resolve('@goodboy008/labelize-wasm/init'));
    const labelize = await import(pathToFileURL(path.join(folder, 'labelize_wasm_bg.js')).href);
    const wasm = fs.readFileSync(path.join(folder, 'labelize_wasm_bg.wasm'));
    const { instance } = await WebAssembly.instantiate(wasm, { './labelize_wasm_bg.js': labelize });
    labelize.__wbg_set_wasm(instance.exports);
    instance.exports.__wbindgen_start();
    return labelize;
  })();
  return engine;
}

async function renderOffline(zpl, { density }, { width, height }, format) {
  const labelize = await loadLabelize();
  // A label has a whole number of dots, e.g. 812 for 4 inches at 203 dpi
  const dpmm = parseInt(density, 10);
  const mm = (inches) => Math.max(1, Math.floor(inches * dpi(dpmm))) / dpmm;
  // Labelize skips a last field without ^FS, which printers do print
  const closed = zpl.replace(/\^XZ/gi, '^FS^XZ');
  try {
    return Buffer.from(
      labelize.lz_render_lang(Buffer.from(closed, 'utf8'), mm(width), mm(height), dpmm, true, format === 'pdf', 'zpl')
    );
  } catch (err) {
    if (err instanceof WebAssembly.RuntimeError) engine = undefined; // it crashed: load a fresh copy next time
    const message = String(err?.message ?? err).replace(/^\d:/, '');
    throw new Error(message === 'No labels found' ? 'This ZPL prints nothing' : message);
  }
}

async function renderWithLabelary(zpl, { density }, { width, height }, format, baseUrl) {
  const size = `${Math.min(width, MAX_LABELARY_WIDTH)}x${height}`;
  const response = await fetch(`${baseUrl}/v1/printers/${density}dpmm/labels/${size}/0/`, {
    method: 'POST',
    body: zpl,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: format === 'pdf' ? 'application/pdf' : 'image/png',
    },
  });
  if (!response.ok) {
    throw new Error(`Labelary API error (${response.status}): ${await response.text()}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Render one label to a Buffer. settings: density, width, height, unit.
 * Options: format 'png' (default) or 'pdf', and labelaryUrl to use Labelary.
 */
async function render(zpl, settings, { format = 'png', labelaryUrl } = {}) {
  const size = labelSize(settings);
  return labelaryUrl
    ? renderWithLabelary(zpl, settings, size, format, labelaryUrl)
    : renderOffline(zpl, settings, size, format);
}

module.exports = { render, labelSize, dpi };
