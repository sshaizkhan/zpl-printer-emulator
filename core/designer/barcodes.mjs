// Digits of an EAN or UPC number, with or without its check digit
const isNumberOf = (length) => (data) => {
  const digits = [...data].map(Number);
  if (!/^\d+$/.test(data) || digits.length < length || digits.length > length + 1) return false;
  // The last one before the check digit counts three times, and then every second one
  const sum = digits.slice(0, length).reduceRight((total, digit, i) => total + digit * ((length - i) % 2 ? 3 : 1), 0);
  return digits.length === length || digits[length] === (10 - (sum % 10)) % 10;
};
const matches = (pattern) => (data) => pattern.test(data);

/**
 * The barcodes of the designer, by command. height, text and above are the numbers of the parameters with the
 * height of the bars, the text line, and whether that is above the bars. Two-dimensional barcodes have module
 * instead: the size of a square. inUnits is the parameter of command that ^MU counts for. type is the parameter with
 * one of DATABAR_TYPES. sample is data that it can hold, and holds(data) tells whether that can stay, if not any can.
 */
export const BARCODES = {
  BC: { label: 'Code 128', height: 1, text: 2, above: 3, sample: '12345678' },
  B3: { label: 'Code 39', height: 2, text: 3, above: 4, sample: 'ABC123', holds: matches(/^[\dA-Z\-. $/+%]*$/) },
  BA: { label: 'Code 93', height: 1, text: 2, above: 3, sample: 'ABC123' },
  BE: { label: 'EAN-13', height: 1, text: 2, above: 3, sample: '401234567890', holds: isNumberOf(12) },
  B8: { label: 'EAN-8', height: 1, text: 2, above: 3, sample: '4012345', holds: isNumberOf(7) },
  BU: { label: 'UPC-A', height: 1, text: 2, above: 3, sample: '01234567890', holds: isNumberOf(11) },
  B9: { label: 'UPC-E', height: 1, text: 2, above: 3, sample: '0123456', holds: matches(/^0?\d{6}$/) },
  B1: { label: 'Code 11', height: 2, text: 3, above: 4, sample: '123456', holds: matches(/^[\d-]+$/) },
  B2: { label: 'Interleaved 2 of 5', height: 1, text: 2, above: 3, sample: '1234567890', holds: matches(/^\d+$/) },
  BK: { label: 'Codabar', height: 2, text: 3, above: 4, sample: '123456', holds: matches(/^[\d\-$:/.+]+$/) },
  BR: {
    label: 'GS1 DataBar',
    type: 1,
    module: 2,
    max: 10,
    inUnits: 4,
    command: '^BRN,1,2,2,60',
    sample: '0123456789012',
    holds: matches(/^\d{1,13}$/),
  },
  BQ: { label: 'QR code', module: 2, max: 10, command: '^BQN,2,5', sample: 'https://example.com' },
  BX: { label: 'Data Matrix', module: 1, inUnits: 1, max: 40, command: '^BXN,6,200', sample: '12345678' },
  BO: { label: 'Aztec', module: 1, max: 10, command: '^BON,6', sample: '12345678' },
  B7: { label: 'PDF417', height: 1, inUnits: 1, command: '^B7N,8,5', sample: 'PDF417 holds long texts' },
};

/** Whether a barcode has a direction. A QR code always stands upright, and a MaxiCode has its mode there. */
export const isTurnable = (code) => !/^B[DQ]$/.test(code);

// The kinds of GS1 DataBar that do not hold the sample above
const DATABAR_SAMPLES = {
  7: '01234567890',
  8: '0123456',
  10: '4012345',
  11: '0112345678901231',
  12: '0112345678901231',
};
export const sampleOfDatabar = (type) => DATABAR_SAMPLES[type] ?? BARCODES.BR.sample;

/** The kinds of GS1 DataBar. */
export const DATABAR_TYPES = [
  'Omnidirectional',
  'Truncated',
  'Stacked',
  'Stacked Omnidirectional',
  'Limited',
  'Expanded',
  'UPC-A',
  'UPC-E',
  'EAN-13',
  'EAN-8',
  'GS1-128 with CC-A or CC-B',
  'GS1-128 with CC-C',
].map((name, i) => [String(i + 1), name]);
