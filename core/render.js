/**
 * Turns ZPL into PNG or PDF. Labels are rendered on this machine by Labelize
 * (WebAssembly), or by a Labelary server when a base URL for one is given.
 */
const { decodeHex } = require('./fields');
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

// Labelize 1.16.0 fills a T at the start of a line when font 0 is 40 dots wide and has one of these heights,
// or many of those above 200. At a width of 39 it is right at every height.
const STRIPED_WIDTH = 40;
const HIGHEST_KNOWN = 200;
const STRIPED_HEIGHTS = new Set([
  10, 12, 14, 16, 18, 20, 23, 24, 28, 31, 32, 33, 36, 37, 39, 40, 45, 46, 47, 48, 51, 55, 56, 59, 62, 63, 64, 65, 66,
  67, 69, 72, 73, 74, 75, 77, 78, 80, 83, 87, 90, 91, 92, 93, 94, 96, 102, 105, 107, 109, 110, 111, 112, 113, 117, 124,
  125, 126, 127, 128, 130, 131, 132, 133, 134, 135, 137, 138, 143, 144, 146, 147, 148, 150, 153, 154, 156, 160, 163,
  165, 166, 169, 173, 174, 177, 179, 180, 182, 183, 184, 185, 186, 188, 189, 192, 193, 197, 199,
]);

/**
 * Gives such a T the nearest height at which it is right, which is 41 for ^A0N,40. The width stays the same.
 * The lines of ^TB and ^FPV have no spacing that could make up for another height, so these get a width of 39.
 * The block of ^TB becomes narrower as well, so that its lines hold the same words.
 */
function avoidStripes(zpl, dpmm) {
  let unit = 1; // dots
  let usual = {}; // font of ^CF
  let field = {};
  // Labelize ignores fractions of a dot
  const toDots = (value) => (unit === 1 && /\./.test(value) ? 0 : Math.round(parseFloat(value) * unit) || 0);

  return zpl.replace(
    /\^(?:(F[DV])([^^]*)|(MU|CF|A[A-Z\d@]|FB|TB|FP|FH|SN|FS|XZ)([^^~]*))/gi,
    (command, isData, data, code, rest) => {
      const name = (isData || code).toUpperCase();
      const values = (rest ?? '').split(',').map((value) => value.trim());
      if (name === 'MU') unit = { D: 1, M: dpmm, I: dpmm * 25.4 }[values[0].toUpperCase()] ?? unit;
      if (name === 'CF') {
        const height = toDots(values[1]) || usual.height || toDots(values[2]);
        usual = { name: values[0] || usual.name, turn: '', height, width: toDots(values[2]) || height };
      }
      if (name[0] === 'A') {
        const height = toDots(values[1]) || toDots(values[2]);
        field.font = { name: name[1], turn: values[0].slice(0, 1), height, width: toDots(values[2]) || height };
      }
      if (name === 'FB') field.block = values;
      if (name === 'TB') field.textBlock = values;
      if (name === 'FP') field.isVertical = /^V/i.test(values[0]);
      if (name === 'FH') field.hex = values[0][0] ?? '_';
      if (name === 'FS' || name === 'XZ') field = {};
      if (!isData && name !== 'SN') return command;

      const { font = usual, block, textBlock, isVertical, hex } = field;
      const hasLines = block || textBlock || isVertical;
      const height = Math.max(font.height, 10); // the smallest that Labelize draws
      if (font.name !== '0' || font.width !== STRIPED_WIDTH) return command;
      if (height <= HIGHEST_KNOWN && !STRIPED_HEIGHTS.has(height)) return command;
      const text = (isData ? data : rest).replace(/[\r\n]/g, '');
      if (!(hasLines ? /T/ : /^T/).test(hex ? decodeHex(text, hex) : text)) return command;

      const setSize = (high, wide) => `^A0${font.turn},${high / unit},${wide / unit}`;
      if (textBlock || isVertical || height > HIGHEST_KNOWN) {
        const narrow = STRIPED_WIDTH - 1;
        const [turn, width, ...others] = textBlock ?? [];
        const narrowBlock = `^TB${[turn, Math.round((toDots(width) * narrow) / STRIPED_WIDTH) / unit, ...others]}`;
        return setSize(height, narrow) + (textBlock ? narrowBlock : '') + command;
      }

      let change = 1;
      while (STRIPED_HEIGHTS.has(height + change)) change = change > 0 ? -change : 1 - change;
      const size = setSize(height + change, font.width);
      if (!block) return size + command;
      const [width, lines = '', spacing, ...others] = block;
      // The lines stay where they are
      return `${size}^FB${[width, lines, (toDots(spacing) - change) / unit, ...others]}${command}`;
    }
  );
}

function forLabelize(zpl, dpmm) {
  return avoidStripes(placeGraphics(zpl, dpmm), dpmm)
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
