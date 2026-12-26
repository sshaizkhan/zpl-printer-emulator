/**
 * The barcodes of the designer, by command. height, text and above are the numbers of the parameters with the
 * height of the bars, the text line, and whether that is above the bars. Two-dimensional barcodes have module
 * instead: the size of a square. sample is data that it can hold.
 */
export const BARCODES = {
  BC: { label: 'Code 128', height: 1, text: 2, above: 3, sample: '12345678' },
  B3: { label: 'Code 39', height: 2, text: 3, above: 4, sample: 'ABC123' },
  BA: { label: 'Code 93', height: 1, text: 2, above: 3, sample: 'ABC123' },
  BE: { label: 'EAN-13', height: 1, text: 2, above: 3, sample: '401234567890' },
  B8: { label: 'EAN-8', height: 1, text: 2, above: 3, sample: '4012345' },
  BU: { label: 'UPC-A', height: 1, text: 2, above: 3, sample: '01234567890' },
  B9: { label: 'UPC-E', height: 1, text: 2, above: 3, sample: '0123456' },
  B2: { label: 'Interleaved 2 of 5', height: 1, text: 2, above: 3, sample: '1234567890' },
  BK: { label: 'Codabar', height: 2, text: 3, above: 4, sample: '123456' },
  BQ: { label: 'QR code', module: 2, max: 10, command: '^BQN,2,5', sample: 'https://example.com' },
  BX: { label: 'Data Matrix', module: 1, max: 40, command: '^BXN,6,200', sample: '12345678' },
  BO: { label: 'Aztec', module: 1, max: 10, command: '^BON,6', sample: '12345678' },
  B7: { label: 'PDF417', height: 1, command: '^B7N,8,5', sample: 'PDF417 holds long texts' },
};
