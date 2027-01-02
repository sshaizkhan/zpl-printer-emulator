const { SPECIAL, START, hasCodes, modeOf } = require('./code128');
const { isBarcode, printText, readCharset } = require('./character-sets');
const { decodeHex, indicatorOf } = require('./hex');
const { firstSerial } = require('./serial');
const { readBlockText } = require('./text-block');
const { groupFields, originOfParts, tokenize } = require('./tokens');
const { DOTS, followUnit } = require('./units');

// Barcode commands and the type they are reported as
const BARCODES = {
  B0: 'aztec',
  B1: 'code11',
  B2: 'interleaved2of5',
  B3: 'code39',
  B4: 'code49',
  B5: 'planet',
  B7: 'pdf417',
  B8: 'ean8',
  B9: 'upce',
  BA: 'code93',
  BB: 'codablock',
  BC: 'code128',
  BD: 'maxicode',
  BE: 'ean13',
  BF: 'micropdf417',
  BI: 'industrial2of5',
  BJ: 'standard2of5',
  BK: 'codabar',
  BL: 'logmars',
  BM: 'msi',
  BO: 'aztec',
  BP: 'plessey',
  BQ: 'qrcode',
  BR: 'gs1databar',
  BS: 'upcextension',
  BT: 'tlc39',
  BU: 'upca',
  BX: 'datamatrix',
  BZ: 'postal',
};
const CHARACTERS = Object.fromEntries(Object.entries(SPECIAL).map(([character, code]) => [code, character])); // of ^BC
const GROUP_SEPARATOR = '\x1d'; // what a scanner returns for FNC1

// Parts of data in manual mode: digits, letters or Kanji up to a comma, or a number of bytes
const QR_PART = /^(?:[NAK]([^,]*)(?:,|$)|B(\d{4}))/i;

// The data of a QR code after its header (one of several codes), error correction and mode
function qrData(data) {
  const [, header, mode] = /^(D\d{4}[\dA-F]{2},)?[HQML]?(A,|M,)/i.exec(data) ?? [];
  if (!mode) return data;
  let rest = data.slice(data.toUpperCase().indexOf(mode.toUpperCase(), header?.length ?? 0) + mode.length);
  if (/^A/i.test(mode)) return rest;
  if (!header) return rest.replace(/^(?:[NAK]|B\d{4})/i, '');
  let result = '';
  for (let part = QR_PART.exec(rest); part; part = QR_PART.exec(rest)) {
    const [all, text, count] = part;
    rest = rest.slice(all.length);
    const bytes = Buffer.from(rest);
    result += text ?? bytes.subarray(0, Number(count)).toString();
    if (count) rest = bytes.subarray(Number(count)).toString().replace(/^,/, '');
  }
  return result + rest;
}

// Remove the parts that instruct the printer and are not in the barcode
function barcodeData(type, data, mode) {
  if (type === 'qrcode') return qrData(data);
  if (type === 'pdf417') return data.replace(/\\([^])/g, (_, next) => (next === '&' ? '\r\n' : next));
  if (type !== 'code128' || !hasCodes(mode, data)) return data;
  return data
    .replace(START, '')
    .replace(/^>8/, '')
    .replace(/>./g, (code) => (code === '>8' ? GROUP_SEPARATOR : (CHARACTERS[code] ?? '')));
}

/** The same as fields(), with the tokens of each one, see tokens.js. */
function readFields(zpl, density = 8, omitted = []) {
  const found = [];
  let unit = DOTS;
  let charset = 0;
  let count = 0; // of the barcodes
  const toDots = (value) => Math.round(parseFloat(value) * unit.dots) || 0;
  for (const tokens of groupFields(tokenize(zpl))) {
    const hex = indicatorOf(tokens);
    let [type, data, mode, block, x, y] = ['text', '', '', null, 0, 0];
    for (const { name, code, parameters } of tokens) {
      if (name === '^FD' || name === '^FV') data = parameters;
      else if (name === '^SN') data = firstSerial(parameters, hex);
      else if (name === '^FO' || name === '^FT') {
        [x, y = 0] = parameters.split(',').map(toDots);
      } else if (name === '^MU') unit = followUnit(parameters, density, unit);
      else if (name === '^CI') charset = readCharset(parameters);
      else if (name === '^FB' || name === '^TB') block = name;
      else if (name?.[0] === '^' && Object.hasOwn(BARCODES, code)) {
        type = BARCODES[code];
        if (code === 'BC') mode = modeOf(parameters);
      }
    }
    const origin = originOfParts(tokens);
    if (origin) [x, y] = origin.map(toDots);
    data = data.replace(/[\r\n]/g, '');
    if (isBarcode(tokens) && omitted.includes(count++)) continue;
    if (!data || origin?.includes('E')) continue;
    data = isBarcode(tokens) ? decodeHex(data, hex, charset) : printText(data, tokens, charset);
    if (type !== 'text') data = barcodeData(type, data, mode);
    else if (block) data = readBlockText(data, block === '^TB');
    found.push({ type, data, x, y, tokens });
  }
  return found;
}

/**
 * List the texts and barcodes of a label, in the order of its ZPL:
 * [{ type: 'text', data: 'Hello', x: 50, y: 50 }, { type: 'code128', data: '123', x: 50, y: 90 }]
 *
 * x and y are the values of ^FO or ^FT in dots, for a printer with this density in dots per mm. data is what the ZPL
 * contains, so a check digit that the printer adds is missing. omitted has the numbers of the barcodes that are not
 * printed, see render().
 */
const fields = (zpl, density, omitted) => readFields(zpl, density, omitted).map(({ tokens, ...field }) => field);

module.exports = { BARCODES, fields, readFields };
