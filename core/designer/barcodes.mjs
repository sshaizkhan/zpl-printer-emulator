/**
 * The barcodes of the designer, by command. height, text and above are the numbers of the parameters with the
 * height of the bars, the text line, and whether that is above the bars. Two-dimensional barcodes have module
 * instead: the size of a square. inUnits is the parameter of command that ^MU counts for. type is the parameter with
 * one of DATABAR_TYPES. sample is data that it can hold.
 */
export const BARCODES = {
  BC: { label: 'Code 128', height: 1, text: 2, above: 3, sample: '12345678' },
  B3: { label: 'Code 39', height: 2, text: 3, above: 4, sample: 'ABC123' },
  BA: { label: 'Code 93', height: 1, text: 2, above: 3, sample: 'ABC123' },
  BE: { label: 'EAN-13', height: 1, text: 2, above: 3, sample: '401234567890' },
  B8: { label: 'EAN-8', height: 1, text: 2, above: 3, sample: '4012345' },
  BU: { label: 'UPC-A', height: 1, text: 2, above: 3, sample: '01234567890' },
  B9: { label: 'UPC-E', height: 1, text: 2, above: 3, sample: '0123456' },
  B1: { label: 'Code 11', height: 2, text: 3, above: 4, sample: '123456' },
  B2: { label: 'Interleaved 2 of 5', height: 1, text: 2, above: 3, sample: '1234567890' },
  BK: { label: 'Codabar', height: 2, text: 3, above: 4, sample: '123456' },
  BR: {
    label: 'GS1 DataBar',
    type: 1,
    module: 2,
    max: 10,
    inUnits: 4,
    command: '^BRN,1,2,2,60',
    sample: '0123456789012',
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
