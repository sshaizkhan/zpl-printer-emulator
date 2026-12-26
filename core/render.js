/**
 * Turns ZPL into PNG or PDF. Labels are rendered on this machine by Labelize
 * (WebAssembly), or by a Labelary server when a base URL for one is given.
 */
const { readLabelize } = require('./labelize');
const { placeGraphics } = require('./typeset');

const DPI = { 6: 152, 8: 203, 12: 300, 24: 600 };
const MAX_LABELARY_WIDTH = 15; // inches

const dpi = (density) => DPI[density] || density * 25.4;

// Label size in inches
function labelSize({ width, height, unit }) {
  const perInch = { 1: 1, 2: 2.54, 3: 25.4 }[unit] || 96.5;
  const inches = (value) => Math.round((parseFloat(value) * 1000) / perInch) / 1000;
  return { width: inches(width), height: inches(height) };
}

// Labels have a whole number of dots, e.g. 812 for 4 inches at 203 dpi.
// A little is added because 0.005 * 600 is less than 3 for a computer.
const inchesToDots = (inches, density) => Math.floor(inches * dpi(density) + 1e-6);

let engine;
let memory; // of the engine
// Loads the engine by hand instead of importing the package, so that a fresh copy can
// replace one that crashed. Not for an Electron page: import() crashes there.
function loadLabelize() {
  engine ??= (async () => {
    const { labelize, wasm } = await readLabelize();
    const { instance } = await WebAssembly.instantiate(wasm, { './labelize_wasm_bg.js': labelize });
    memory?.grow(0); // detaches the memory of the crashed copy, which the JavaScript half would go on using
    memory = instance.exports.memory;
    labelize.__wbg_set_wasm(instance.exports);
    instance.exports.__wbindgen_start();
    return labelize;
  })().catch((err) => {
    engine = undefined; // the online demo downloads it, which can work the next time
    throw err;
  });
  return engine;
}

const CODE39 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';

// What a printer does with the data of a barcode, but Labelize does not
const BARCODE_DATA = {
  2: (data, parameters) => (parameters[4]?.toUpperCase() !== 'Y' && data.length % 2 ? `0${data}` : data),
  3: (data, parameters) => {
    const values = [...data].map((character) => CODE39.indexOf(character));
    if (parameters[1]?.toUpperCase() !== 'Y' || values.includes(-1)) return data;
    return data + CODE39[values.reduce((sum, value) => sum + value, 0) % 43]; // check character
  },
  9: (data) => (/^\d{10}$/.test(data) ? `0${data}` : data), // UPC-E without the number system
};

function forLabelize(zpl, dpmm) {
  return placeGraphics(zpl, dpmm)
    .replace(/(\^B([239])([^^~]*)(?:\^(?!F[DSV]|B|XZ)[^^~]*)*\^F[DV])([^^]*)/gi, (_, start, type, parameters, data) => {
      const text = data.replace(/[\r\n]/g, '');
      return start + BARCODE_DATA[type](text, parameters.trim().split(','));
    })
    .replace(/\^IS[^^~]*/gi, '') // it prints no label with it
    .replace(/\^XZ/gi, '^FS^XZ'); // it skips a last field without ^FS, which printers do print
}

async function renderOffline(zpl, { density }, { width, height }, format) {
  const labelize = await loadLabelize();
  const dpmm = parseInt(density, 10);
  const mm = (inches) => Math.max(1, inchesToDots(inches, dpmm)) / dpmm;
  try {
    return Buffer.from(
      labelize.lz_render_lang(
        Buffer.from(forLabelize(zpl, dpmm), 'utf8'),
        mm(width),
        mm(height),
        dpmm,
        true,
        format === 'pdf',
        'zpl'
      )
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

module.exports = { render, labelSize, inchesToDots, dpi };
