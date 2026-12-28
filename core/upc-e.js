/** The digits and the bars of UPC-E barcodes. */
const { fields } = require('./fields');

// The bars of the digits 0 to 9 with odd parity. With even parity they are inverted and mirrored.
const ODD = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
// Which digits have even parity, for each check digit. With number system 1 it is the other way round.
const EVEN = ['111000', '110100', '110010', '110001', '101100', '100110', '100011', '101010', '101001', '100101'];

/** Shortens a manufacturer and a product code of 5 digits each */
function shorten(manufacturer, product) {
  if (/[012]00$/.test(manufacturer)) return manufacturer.slice(0, 2) + product.slice(2) + manufacturer[2];
  if (manufacturer.endsWith('00')) return `${manufacturer.slice(0, 3)}${product.slice(3)}3`;
  if (manufacturer.endsWith('0')) return `${manufacturer.slice(0, 4)}${product[4]}4`;
  return manufacturer + Math.max(product[4], 5);
}

/** The number system and the six digits that a printer makes of the digits in ^FD, as measured with Labelary */
function toUpcE(digits) {
  if (digits.length <= 6) return digits.padStart(7, '0');
  if (digits.length <= 8) return digits.slice(0, 7);
  return `0${shorten(digits.slice(0, 5), digits.slice(5, 10).padEnd(5, '0'))}`;
}

/** The check digit of what toUpcE() returns */
function checkDigitOf(code) {
  const [system, digits, last] = [code[0], code.slice(1, 6), code[6]];
  let long = `${digits}0000${last}`;
  if (last <= '2') long = `${digits.slice(0, 2)}${last}0000${digits.slice(2)}`;
  else if (last === '3') long = `${digits.slice(0, 3)}00000${digits.slice(3)}`;
  else if (last === '4') long = `${digits.slice(0, 4)}00000${digits[4]}`;
  const sum = [...(system + long)].reduce((total, digit, i) => total + digit * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10;
}

/** The digits that a printer makes of the data of a field, or undefined without data. See toUpcE(). */
function codeOf(field) {
  const digits = fields(field)[0]?.data.replace(/\D/g, '');
  return digits && toUpcE(digits);
}

/** The field with other digits */
const withDigits = (field, digits) => `${field.replace(/\^(?:FH|SN)[^^~]*|\^F[DV][^^]*/gi, '')}^FD${digits}`;

/** Gives all UPC-E of a label the digits of a printer. Labelize shortens some long numbers in another way. */
function shortenUpcE(zpl) {
  if (!/\^B9/i.test(zpl)) return zpl;
  return zpl
    .split(/(?=\^(?:F[OST]|X[AZ]))/i)
    .map((field) => {
      const code = /\^B9/i.test(field) && codeOf(field);
      return code ? withDigits(field, code) : field;
    })
    .join('');
}

const invert = (bars) => bars.replace(/./g, (bar) => 1 - bar);

/** The bars between those at the edges, as a text with 1 for each black module */
function barsOf(code) {
  const parity = EVEN[checkDigitOf(code)];
  return [...code.slice(1)]
    .map((digit, i) => {
      const isEven = (parity[i] === '1') !== (code[0] === '1');
      return isEven ? [...invert(ODD[digit])].reverse().join('') : ODD[digit];
    })
    .join('');
}

module.exports = { codeOf, checkDigitOf, barsOf, shortenUpcE, withDigits };
