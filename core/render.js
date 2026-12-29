/**
 * Turns ZPL into PNG or PDF. Labels are rendered on this machine by Labelize
 * (WebAssembly), or by a Labelary server when a base URL for one is given.
 */
const { PNG } = require('pngjs');
const { completeSizes } = require('./barcode-sizes');
const { linkBoxFont } = require('./box-font');
const { localTime } = require('./clock');
const { fixEscapes } = require('./data-matrix');
const { limitFonts } = require('./fonts');
const { decodeImages, findDamage } = require('./image-data');
const { readLabelize } = require('./labelize');
const { omitBarcodes } = require('./omissions');
const { readCodes } = require('./code128');
const { completeRetail } = require('./retail-digits');
const { printSerials } = require('./serial');
const { placeFields } = require('./typeset');
const { DOTS, MAX_INCHES, dpi, followUnit, inchesToDots, labelSize } = require('./units');
const { toUtf8 } = require('./character-sets');
const { shortenUpcE } = require('./upc-e');

const PRINTS_NOTHING = 'This ZPL prints nothing'; // the message of an error
const MAX_LABELARY_WIDTH = MAX_INCHES.width;

let engine;
let memory; // of the engine
let printTime; // for ^FC, set before each label
// Loads the engine by hand instead of importing the package, so that a fresh copy can
// replace one that crashed. Not for an Electron page: import() crashes there.
function loadLabelize() {
  engine ??= (async () => {
    const { labelize, wasm } = await readLabelize();
    const getTime = Object.keys(labelize).find((name) => name.startsWith('__wbg_getTime_')); // it only knows UTC
    const imports = { ...labelize, [getTime]: () => printTime };
    const { instance } = await WebAssembly.instantiate(wasm, { './labelize_wasm_bg.js': imports });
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

// For Labelize, an inch is 25.4 mm, which are 305 dots at 300 dpi. A printer has 300.
function roundInches(zpl, dpmm) {
  let unit = DOTS;
  return zpl.replace(/\^MU([^^~]*)/gi, (command, parameters) => {
    unit = followUnit(parameters, dpmm, unit);
    if (/^\s*I/i.test(parameters)) return `^MUD,1,${dpi(dpmm)}`;
    return /^\s*D/i.test(parameters) ? `^MUD,1,${unit.conversion}` : command;
  });
}

function forLabelize(zpl, dpmm) {
  return roundInches(readCodes(shortenUpcE(zpl)), dpmm)
    .replace(/\^IS[^^~]*/gi, '') // it prints no label with it
    .replace(/\^XZ/gi, '^FS^XZ'); // it skips a last field without ^FS, which printers do print
}

// Of an error of Labelize
function reasonOf(err) {
  const message = String(err?.message ?? err).replace(/^\d:/, '');
  return message === 'No labels found' ? PRINTS_NOTHING : message;
}

async function renderOffline(sent, { density }, { width, height }, { format, time, onOmitted }) {
  const damage = findDamage(sent);
  if (damage) throw new Error(damage);
  const zpl = linkBoxFont(toUtf8(fixEscapes(completeRetail(printSerials(decodeImages(sent))))));
  const labelize = await loadLabelize();
  printTime = time; // nothing below waits, so no other label can change it
  const dpmm = parseInt(density, 10);
  const mm = (inches) => Math.max(1, inchesToDots(inches, dpmm)) / dpmm;
  const draw = (label, wide, high, isPdf = false) =>
    Buffer.from(
      labelize.lz_render_lang(Buffer.from(forLabelize(label, dpmm), 'utf8'), wide, high, dpmm, true, isPdf, 'zpl')
    );
  const side = Math.max(mm(width), mm(height)); // a field can be turned
  const measure = (label, dots) => {
    try {
      return PNG.sync.read(draw(label, side, dots ? dots / dpmm : side));
    } catch (err) {
      if (err instanceof WebAssembly.RuntimeError) throw err;
      return { width: 0, height: 0, data: [] }; // the error is about the field, so the label has it as well
    }
  };
  const print = (label) => {
    const placed = placeFields(completeSizes(label, dpmm, measure), dpmm, measure);
    return draw(placed, mm(width), mm(height), format === 'pdf');
  };
  const findProblem = (label) => {
    try {
      draw(label, 1, 1);
      return null;
    } catch (err) {
      if (err instanceof WebAssembly.RuntimeError) throw err;
      return reasonOf(err);
    }
  };
  const printRest = (label, problem) => {
    if (!onOmitted || problem instanceof WebAssembly.RuntimeError) throw problem;
    const { rest, omitted } = omitBarcodes(label, (part) => {
      const reason = findProblem(part);
      return reason === PRINTS_NOTHING ? null : reason;
    });
    if (!omitted.length || findProblem(rest) === PRINTS_NOTHING) throw problem;
    const image = print(rest);
    for (const { number, command, reason } of omitted) {
      const message = `The barcode ${command} is not printed: ${reason.replace(/^Render error: (?:invalid data: )?/, '')}`;
      onOmitted({ number, message });
    }
    return image;
  };
  try {
    const fonts = limitFonts(zpl, dpmm, Math.round(side * dpmm));
    try {
      return print(fonts);
    } catch (err) {
      return printRest(fonts, err);
    }
  } catch (err) {
    if (err instanceof WebAssembly.RuntimeError) {
      engine = undefined; // it crashed: load a fresh copy next time
      const dots = [width, height].map((inches) => inchesToDots(inches, dpmm)).join(' x ');
      throw new Error(`This label of ${width} x ${height} inches (${dots} dots) cannot be rendered: ${err.message}`);
    }
    throw new Error(reasonOf(err));
  }
}

// Only for a service that does not work. Meanwhile the labels after this one wait.
const LABELARY_SECONDS = 10;
const SIGNATURES = { png: Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), pdf: Buffer.from('%PDF-') };

async function renderWithLabelary(zpl, { density }, { width, height }, format, baseUrl) {
  const size = `${Math.min(width, MAX_LABELARY_WIDTH)}x${height}`;
  let response;
  let body;
  try {
    response = await fetch(`${baseUrl}/v1/printers/${density}dpmm/labels/${size}/0/`, {
      method: 'POST',
      body: zpl,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: format === 'pdf' ? 'application/pdf' : 'image/png',
      },
      signal: AbortSignal.timeout(LABELARY_SECONDS * 1000),
    });
    body = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    if (err.name === 'TimeoutError') throw new Error(`Labelary has not answered within ${LABELARY_SECONDS} seconds`);
    const reason = err.cause?.message || err.cause?.code || err.message; // fetch() itself only says that it has failed
    throw new Error(`Labelary cannot be reached: ${reason}`);
  }
  if (!response.ok) throw new Error(`Labelary API error (${response.status}): ${body}`);
  const signature = SIGNATURES[format];
  if (!body.subarray(0, signature.length).equals(signature)) {
    const type = response.headers.get('content-type') ?? 'something else';
    throw new Error(`Labelary has answered with ${type} that is no ${format.toUpperCase()}`);
  }
  return body;
}

/**
 * Render one label to a Buffer. settings: density, width, height, unit.
 * Options:
 * - format: 'png' (default) or 'pdf'
 * - labelaryUrl: to use Labelary
 * - time: which ^FC prints, see localTime()
 * - onOmitted: a barcode that cannot be drawn is left out if something else is printed. This is called for each with
 *   { number, message }, where number counts the barcodes of the label from 0. Without it, the label is an error
 */
async function render(zpl, settings, { format = 'png', labelaryUrl, time = localTime(), onOmitted } = {}) {
  const size = labelSize(settings);
  return labelaryUrl
    ? renderWithLabelary(zpl, settings, size, format, labelaryUrl)
    : renderOffline(zpl, settings, size, { format, time, onOmitted });
}

module.exports = { PRINTS_NOTHING, render };
