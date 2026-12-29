/** The digits of EAN-13, EAN-8 and UPC-A: a printer makes them as many as the barcode has, and adds the check digit. */
const { fields } = require('./fields');

/** By command: the name, and the number of digits without the check digit. */
const RETAIL = { BE: ['EAN-13', 12], B8: ['EAN-8', 7], BU: ['UPC-A', 11] };

/** The field with other digits. */
const withDigits = (field, digits) => `${field.replace(/\^(?:FH|SN)[^^~]*|\^F[DV][^^]*/gi, '')}^FD${digits}`;

/** change is called with each field. */
const mapFields = (zpl, change) =>
  zpl
    .split(/(?=\^(?:F[OST]|X[AZ]))/i)
    .map(change)
    .join('');

/** Puts zeros in front of digits that are too few, and removes those that are too many. */
function completeRetail(zpl) {
  if (!/\^B[8EU]/i.test(zpl)) return zpl;
  return mapFields(zpl, (field) => {
    const [, code] = /\^(B[8EU])/i.exec(field) ?? [];
    const digits = code && fields(field)[0]?.data;
    if (!digits || !/^\d+$/.test(digits)) return field;
    const [, length] = RETAIL[code.toUpperCase()];
    const isRight = digits.length === length || digits.length === length + 1;
    return isRight ? field : withDigits(field, digits.padStart(length, '0').slice(0, length));
  });
}

module.exports = { RETAIL, completeRetail, mapFields, withDigits };
