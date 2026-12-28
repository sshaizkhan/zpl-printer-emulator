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

/**
 * List the texts and barcodes of a label, in the order of its ZPL:
 * [{ type: 'text', data: 'Hello', x: 50, y: 50 }, { type: 'code128', data: '123', x: 50, y: 90 }]
 *
 * x and y are the values of ^FO or ^FT. data is what the ZPL contains, so a check digit
 * that the printer adds is missing.
 */
function fields(zpl) {
  const found = [];
  let field;
  const start = () => (field = { type: 'text', data: null, hex: null, x: 0, y: 0 });
  const finish = () => {
    if (field.data) {
      let data = field.hex ? decodeHex(field.data, field.hex) : field.data;
      if (field.type !== 'text') data = barcodeData(field.type, data);
      else if (field.block) data = data.replace(/\\&/g, '\n');
      found.push({ type: field.type, data, x: field.x, y: field.y });
    }
    start();
  };

  start();
  // Field data may contain a tilde, the other commands end at one
  for (const [, dataCommand, data, command, parameters] of zpl.matchAll(
    /\^(F[DV])([^^]*)|[\^~]([A-Z][A-Z0-9@])([^^~]*)/gi
  )) {
    const name = (dataCommand || command).toUpperCase();
    if (dataCommand) field.data = data.replace(/[\r\n]/g, '');
    else if (name === 'FS' || name === 'XZ' || name === 'XA') finish();
    else if (name === 'FO' || name === 'FT') {
      finish(); // a printer also starts a new field when ^FS is missing
      [field.x, field.y] = parameters.split(',').map((value) => parseInt(value, 10) || 0);
      field.y ??= 0;
    } else if (name === 'SN') field.data = parameters.split(',')[0].replace(/[\r\n]/g, '');
    else if (name === 'FH') field.hex = parameters.trim()[0] || '_';
    else if (name === 'FB') field.block = true;
    else if (Object.hasOwn(BARCODES, name)) field.type = BARCODES[name];
  }
  finish();
  return found;
}

module.exports = { BARCODES, decodeHex, fields };
