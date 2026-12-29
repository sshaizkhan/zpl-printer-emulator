const { groupFields, tokenize } = require('./tokens');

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
const GROUP_SEPARATOR = '\x1d'; // what a scanner returns for FNC1

// ^FH: _41 is the byte 0x41. Consecutive bytes can form one UTF-8 character.
function decodeHex(data, indicator) {
  const mark = indicator.replace(/[^\w]/g, '\\$&');
  return data.replace(new RegExp(`(?:${mark}[0-9a-f]{2})+`, 'gi'), (codes) =>
    Buffer.from(
      codes.match(new RegExp(`${mark}[0-9a-f]{2}`, 'gi')).map((code) => parseInt(code.slice(-2), 16))
    ).toString('utf8')
  );
}

// Remove the parts that instruct the printer and are not in the barcode
function barcodeData(type, data) {
  if (type === 'qrcode') return data.replace(/^[HQML]?(?:A,|M,[NAK]|M,B\d{4})/i, '');
  if (type !== 'code128') return data;
  return data
    .replace(/^>[9:;]/, '')
    .replace(/^>8/, '')
    .replace(/>(.)/g, (_, code) => ({ 0: '>', 8: GROUP_SEPARATOR })[code] ?? '');
}

// ^SN: the value starts with 1, and only has leading zeros if the third parameter says so
function serialNumber(parameters) {
  const [value, , zeros = ''] = parameters.split(',');
  const isLong = zeros.trim()[0]?.toUpperCase() === 'Y';
  return isLong
    ? value || '1'
    : (value || '1').replace(/0+(?=\d+\D*$)/, (all, at, text) => (/\d$/.test(text.slice(0, at)) ? all : ''));
}

/**
 * List the texts and barcodes of a label, in the order of its ZPL:
 * [{ type: 'text', data: 'Hello', x: 50, y: 50 }, { type: 'code128', data: '123', x: 50, y: 90 }]
 *
 * x and y are the values of ^FO or ^FT. data is what the ZPL contains, so a check digit
 * that the printer adds is missing.
 */
function fields(zpl) {
  const found = [];
  for (const tokens of groupFields(tokenize(zpl))) {
    let [type, data, hex, isBlock, x, y] = ['text', '', null, false, 0, 0];
    for (const { name, code, parameters } of tokens) {
      if (name === '^FD' || name === '^FV') data = parameters;
      else if (name === '^SN') data = serialNumber(parameters);
      else if (name === '^FO' || name === '^FT') {
        [x, y = 0] = parameters.split(',').map((value) => parseInt(value, 10) || 0);
      } else if (name === '^FH') hex = parameters.trim()[0] || '_';
      else if (name === '^FB') isBlock = true;
      else if (name?.[0] === '^' && Object.hasOwn(BARCODES, code)) type = BARCODES[code];
    }
    data = data.replace(/[\r\n]/g, '');
    if (!data) continue;
    if (hex) data = decodeHex(data, hex);
    if (type !== 'text') data = barcodeData(type, data);
    else if (isBlock) data = data.replace(/\\&/g, '\n');
    found.push({ type, data, x, y });
  }
  return found;
}

module.exports = { BARCODES, decodeHex, fields };
