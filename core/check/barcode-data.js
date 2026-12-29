/** Mistakes in the data of a barcode that a printer does not complain about. */
const { RETAIL } = require('../retail-digits');

function checkDigit(digits) {
  const sum = [...digits].reverse().reduce((total, digit, i) => total + digit * (i % 2 ? 1 : 3), 0);
  return String((10 - (sum % 10)) % 10);
}

const warn = (message) => ({ severity: 'warning', message });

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
      return data.replace(/\D/g, '').length > 10
        ? warn('The printer only uses the first 10 digits: 5 for the manufacturer and 5 for the product')
        : null;
    case 'BQ':
      return /^(?:D[^,]*,)?[HQML]?[AM],/i.test(data)
        ? null
        : warn('The data of a QR code must start with its error correction and mode, such as ^FDQA,');
    case 'BX':
      return parameters[2] === '200'
        ? null
        : warn('Most scanners cannot read this old kind of Data Matrix. Set the quality to 200, such as ^BXN,8,200');
    default:
      return null;
  }
}

module.exports = { checkBarcodeData };
