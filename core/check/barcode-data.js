/** Mistakes in the data of a barcode that a printer does not complain about. */
const { START, hasCodes, modeOf } = require('../code128');
const { RETAIL, checkDigit } = require('../retail-digits');

// The last product number of a UPC-E, by the last digits of the manufacturer. Others start with 0.
const PRODUCTS = [
  [/[012]00$/, '00999'],
  [/00$/, '00099'],
  [/0$/, '00009'],
];

const warn = (id, message) => ({ id, severity: 'warning', message });

// Why the printer makes the UPC-E of another product, or null
function checkUpcE(digits) {
  if (digits.length > 10)
    return warn(
      'barcode_data_length',
      'The printer only uses the first 10 digits: 5 for the manufacturer and 5 for the product'
    );
  if (digits.length < 9) return null; // a number that is short already
  if (digits.length === 9)
    return warn('barcode_data_length', 'UPC-E needs 10 digits, but there are 9. The printer puts a 0 behind them');
  const [manufacturer, product] = [digits.slice(0, 5), digits.slice(5)];
  const last = PRODUCTS.find(([ending]) => ending.test(manufacturer))?.[1];
  const [from, to] = last ? ['00000', last] : ['00005', '00009'];
  if (product >= from && product <= to) return null;
  return warn(
    'upce_product',
    `The barcode is that of another product: with the manufacturer ${manufacturer}, UPC-E only has the products ${from} to ${to}, not ${product}`
  );
}

// Mode U of ^BC
function checkCaseCode(data) {
  const content = data.replace(/>./g, '');
  if (/[^\d\s()]/.test(content)) return warn('barcode_invalid_character', 'Mode U of ^BC can only contain digits');
  const { length } = content.replace(/\D/g, '');
  if (length === 19) return null;
  const what = length < 19 ? 'The printer puts zeros behind them' : 'The printer only uses the first 19';
  return warn('barcode_data_length', `Mode U of ^BC needs 19 digits, but there are ${length}. ${what}`);
}

// The codes of ^BC in the subsets B, and in A and C, whose data is pairs of digits
const CODE = /^>[0-9:;<=]/;
const PAIRS = { '>;': 'C', '>5': 'C', '>9': 'A', '>7': 'A' };
const INTO_B = { A: '>6', C: '>6' };

/**
 * What ^BC leaves out of its data, or null: a code that does not exist, with the character after it, and what is no pair
 * of digits in the subsets A and C. Spaces between pairs make no difference.
 */
function findOmitted(data) {
  const start = START.exec(data)?.[0];
  let subset = PAIRS[start] ?? 'B';
  let from = start ? 2 : 0; // of the data in this subset
  for (let i = from; i <= data.length; i++) {
    const isEnd = i === data.length;
    if (!isEnd && data[i] !== '>') continue;
    const code = data.slice(i, i + 2);
    if (!isEnd && !CODE.test(code)) return { code };
    if (subset !== 'B') {
      const pairs = data.slice(from, i).replace(/\s/g, '');
      if (!/^(?:\d\d)*$/.test(pairs)) return { subset, left: pairs.replace(/^(?:\d\d)*/, '') };
    }
    if (isEnd) return null;
    // ^BC only knows a start code at the start, and >6 in subset B stands for something else
    if (/[57]/.test(code[1])) subset = PAIRS[code];
    else if (code === INTO_B[subset]) subset = 'B';
    i++;
    from = i + 1;
  }
  return null;
}

function checkCode128(data, mode) {
  if (mode === 'U') return checkCaseCode(data);
  if (mode === 'D') return checkElements(data);
  const omitted = hasCodes(mode, data) && findOmitted(data);
  if (!omitted) return null;
  const { code, subset, left } = omitted;
  if (code) {
    const what = `^BC has no code ${code}, so printers leave it out. To print a >, write >0`;
    return warn('barcode_invalid_character', what);
  }
  const what = `In subset ${subset} of ^BC, the data is pairs of digits, so "${left.slice(0, 20)}" is not printed as it is written`;
  return warn('barcode_invalid_character', `${what}. Write >6 before it for subset B`);
}

// Application identifiers of GS1 with a fixed length, by their first two digits: how many digits they have with their data
const ELEMENTS = {
  ...{ '00': 20, '01': 16, '02': 16, '03': 16, '04': 18, 20: 4, 41: 16 },
  ...Object.fromEntries([11, 12, 13, 14, 15, 16, 17, 18, 19].map((start) => [start, 8])),
  ...Object.fromEntries([31, 32, 33, 34, 35, 36].map((start) => [start, 10])),
};

const HAS_CHECK_DIGIT = /^(?:0[0-3]|41)/; // printers can add one that is missing

// Mode D of ^BC: a scanner takes as many digits as the identifier needs, also from what follows
function checkElements(data) {
  for (const [, identifier, value] of data.matchAll(/\((\d{2,4})\)([^(]*)/g)) {
    const length = ELEMENTS[identifier.slice(0, 2)] - identifier.length;
    const content = value.replace(/>8|\s/g, '');
    if (!length || content.length === length) continue;
    if (content.length === length - 1 && HAS_CHECK_DIGIT.test(identifier)) continue;
    const what = `GS1 needs ${length} digits after (${identifier}), but there are ${content.length}`;
    return warn('barcode_data_length', `${what}, so a scanner takes the data for something else`);
  }
  return null;
}

/** Returns { id, severity, message } or null. code is that of the command, such as "BE". */
function checkBarcodeData(code, data, parameters) {
  if (RETAIL[code]) {
    const [name, length] = RETAIL[code];
    if (!/^\d+$/.test(data)) return null; // refused when it is rendered
    if (data.length === length) return null; // the printer adds the check digit
    if (data.length !== length + 1) {
      const what =
        data.length < length ? 'The printer puts zeros in front' : `The printer only uses the first ${length}`;
      return warn(
        'barcode_data_length',
        `${name} needs ${length} digits and the check digit, but there are ${data.length}. ${what}`
      );
    }
    const expected = checkDigit(data.slice(0, -1));
    return data.at(-1) === expected
      ? null
      : warn('barcode_check_digit', `The check digit of this ${name} number should be ${expected}, not ${data.at(-1)}`);
  }
  switch (code) {
    case 'B2':
      if (!/^\d+$/.test(data)) return warn('barcode_invalid_character', 'Interleaved 2 of 5 can only contain digits');
      if (data.length % 2 && parameters[4]?.toUpperCase() !== 'Y') {
        return {
          id: 'barcode_digit_added',
          severity: 'info',
          message: 'The number of digits is odd, so the printer adds a 0 in front',
        };
      }
      return null;
    case 'B3':
    case 'BL': {
      const [invalid] = /[^0-9A-Z\-. $/+%]/.exec(data) ?? [];
      return invalid
        ? warn(
            'barcode_invalid_character',
            `Code 39 has no character "${invalid}", only capital letters, digits and -.$/+%`
          )
        : null;
    }
    case 'B9':
      return checkUpcE(data.replace(/\D/g, ''));
    case 'BC':
      return checkCode128(data, modeOf(parameters.join()));
    case 'GS':
      return /^\s*[A-E]/.test(data)
        ? null
        : {
            id: 'unknown_symbol',
            severity: 'error',
            message: `There are only symbols for the letters A to E, so ^GS prints nothing`,
          };
    case 'BQ':
      return /^(?:D[^,]*,)?[HQML]?[AM],/i.test(data)
        ? null
        : warn(
            'qr_header_missing',
            'The data of a QR code must start with its error correction and mode, such as ^FDQA,'
          );
    case 'BX':
      if (parameters[2] !== '200')
        return warn(
          'datamatrix_quality',
          'Most scanners cannot read this old kind of Data Matrix. Set the quality to 200, such as ^BXN,8,200'
        );
      return data.startsWith('_1') && !parameters[6]
        ? warn(
            'datamatrix_fnc1',
            'This prints the characters _1. For the FNC1 of GS1, name _ as the escape character: ^BXN,8,200,,,,_'
          )
        : null;
    default:
      return null;
  }
}

module.exports = { checkBarcodeData };
