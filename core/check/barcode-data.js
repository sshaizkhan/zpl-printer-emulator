/** Mistakes in the data of a barcode that a printer does not complain about. */
const { RETAIL, checkDigit } = require('../retail-digits');

// The last product number of a UPC-E, by the last digits of the manufacturer. Others start with 0.
const PRODUCTS = [
  [/[012]00$/, '00999'],
  [/00$/, '00099'],
  [/0$/, '00009'],
];

// Why the printer makes the UPC-E of another product, or null
function checkUpcE(digits) {
  if (digits.length > 10)
    return 'The printer only uses the first 10 digits: 5 for the manufacturer and 5 for the product';
  if (digits.length < 9) return null; // a number that is short already
  if (digits.length === 9) return 'UPC-E needs 10 digits, but there are 9. The printer puts a 0 behind them';
  const [manufacturer, product] = [digits.slice(0, 5), digits.slice(5)];
  const last = PRODUCTS.find(([ending]) => ending.test(manufacturer))?.[1];
  const [from, to] = last ? ['00000', last] : ['00005', '00009'];
  if (product >= from && product <= to) return null;
  return `The barcode is that of another product: with the manufacturer ${manufacturer}, UPC-E only has the products ${from} to ${to}, not ${product}`;
}

// Mode U of ^BC
function checkCaseCode(data) {
  const content = data.replace(/>./g, '');
  if (/[^\d\s()]/.test(content)) return 'Mode U of ^BC can only contain digits';
  const { length } = content.replace(/\D/g, '');
  if (length === 19) return null;
  const what = length < 19 ? 'The printer puts zeros behind them' : 'The printer only uses the first 19';
  return `Mode U of ^BC needs 19 digits, but there are ${length}. ${what}`;
}

const warn = (message) => ({ severity: 'warning', message });
const warnIf = (message) => message && warn(message);

/** Returns { severity, message } or null. code is that of the command, such as "BE". */
function checkBarcodeData(code, data, parameters) {
  if (RETAIL[code]) {
    const [name, length] = RETAIL[code];
    if (!/^\d+$/.test(data)) return null; // refused when it is rendered
    if (data.length === length) return null; // the printer adds the check digit
    if (data.length !== length + 1) {
      const what =
        data.length < length ? 'The printer puts zeros in front' : `The printer only uses the first ${length}`;
      return warn(`${name} needs ${length} digits and the check digit, but there are ${data.length}. ${what}`);
    }
    const expected = checkDigit(data.slice(0, -1));
    return data.at(-1) === expected
      ? null
      : warn(`The check digit of this ${name} number should be ${expected}, not ${data.at(-1)}`);
  }
  switch (code) {
    case 'B2':
      if (!/^\d+$/.test(data)) return warn('Interleaved 2 of 5 can only contain digits');
      if (data.length % 2 && parameters[4]?.toUpperCase() !== 'Y') {
        return { severity: 'info', message: 'The number of digits is odd, so the printer adds a 0 in front' };
      }
      return null;
    case 'B3':
    case 'BL': {
      const [invalid] = /[^0-9A-Z\-. $/+%]/.exec(data) ?? [];
      return invalid ? warn(`Code 39 has no character "${invalid}", only capital letters, digits and -.$/+%`) : null;
    }
    case 'B9':
      return warnIf(checkUpcE(data.replace(/\D/g, '')));
    case 'BC':
      return parameters[5]?.toUpperCase() === 'U' ? warnIf(checkCaseCode(data)) : null;
    case 'GS':
      return /^\s*[A-E]/.test(data)
        ? null
        : { severity: 'error', message: `There are only symbols for the letters A to E, so ^GS prints nothing` };
    case 'BQ':
      return /^(?:D[^,]*,)?[HQML]?[AM],/i.test(data)
        ? null
        : warn('The data of a QR code must start with its error correction and mode, such as ^FDQA,');
    case 'BX':
      if (parameters[2] !== '200')
        return warn(
          'Most scanners cannot read this old kind of Data Matrix. Set the quality to 200, such as ^BXN,8,200'
        );
      return data.startsWith('_1') && !parameters[6]
        ? warn('This prints the characters _1. For the FNC1 of GS1, name _ as the escape character: ^BXN,8,200,,,,_')
        : null;
    default:
      return null;
  }
}

module.exports = { checkBarcodeData };
