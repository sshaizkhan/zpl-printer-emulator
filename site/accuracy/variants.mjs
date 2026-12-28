// More labels of each barcode for the accuracy page. The examples only show barcodes with wide bars that are upright
// and placed with ^FO.
import { label, PAPER } from '../../web/client/src/examples/label.js';

const TEXT = 'https://example.com';
const DATABAR = '0950110153000';

// The command and the data for the examples with these IDs. ? is the orientation, and # the size of the squares or
// bars. Commands without # get it from ^BY.
const BARCODES = {
  'code-128': ['^BC?,50', 'PACK-42'],
  'code-39': ['^B3?,N,50', 'BIN 7'],
  'code-93': ['^BA?,50', 'BIN 7'],
  'ean-13': ['^BE?,50', '400638133393'],
  'ean-8': ['^B8?,50', '9638507'],
  'upc-a': ['^BU?,50', '03600029145'],
  'upc-e': ['^B9?,50', '1230000045'],
  'upc-extension': ['^BS?,50', '52495'],
  'interleaved-2-of-5': ['^B2?,50', '123456'],
  'industrial-2-of-5': ['^BI?,50', '12345'],
  'standard-2-of-5': ['^BJ?,50', '12345'],
  'code-11': ['^B1?,N,50', '555-0123'],
  codabar: ['^BK?,N,50', '123456'],
  logmars: ['^BL?,50', '12AB'],
  msi: ['^BM?,B,50', '123456'],
  plessey: ['^BP?,N,50', '12AF'],
  'qr-code': ['^BQN,2,#', `QA,${TEXT}`],
  'data-matrix': ['^BX?,#,200', TEXT],
  pdf417: ['^B7?,4,2,2', TEXT],
  'micro-pdf417': ['^BF?,4,7', 'ABC123'],
  aztec: ['^B0?,#', TEXT],
  'gs1-databar': ['^BR?,1,#,1,50', DATABAR],
  postal: ['^BZ?,40,Y,N,0', '100011234'],
  planet: ['^B5?,40,Y', '12345678901'],
};

// Labels that only some barcodes have
const MORE = {
  'upc-e': [
    {
      say: 'Numbers that are shortened in different ways.',
      zpl: label(
        ...['2300000451', '2310000451', '2345000007', '1234500006'].map(
          (data, i) => `^FO${60 + (i % 2) * 300},${i < 2 ? 60 : 240}^BY2^B9N,80^FD${data}^FS`
        )
      ),
      paper: PAPER,
    },
  ],
};

const draw = ([command, data], size, position, orientation = 'N') =>
  `^${position}^BY${size}${command.replace('?', orientation).replace('#', size)}^FD${data}^FS`;

// places: [position, orientation]. A QR Code is never turned, so it is only in the first place.
const place = (barcode, places) =>
  label(
    ...places
      .slice(0, barcode[0].includes('?') ? undefined : 1)
      .map(([position, orientation]) => draw(barcode, 2, position, orientation))
  );

/** Labels like those of an example: [{ say, zpl, paper }] */
export function variantsOf(id) {
  const barcode = BARCODES[id];
  if (!barcode) return [];
  const isTurned = barcode[0].includes('?');
  const paper = { ...PAPER, height: isTurned ? '4' : '2' };
  return [
    {
      say: 'The smallest sizes, 1 and 2 dots.',
      zpl: label(draw(barcode, 1, 'FO60,60'), draw(barcode, 2, 'FO60,200')),
      paper: PAPER,
    },
    {
      say: `${isTurned ? 'All directions, placed' : 'Placed'} with \`^FO\`.`,
      zpl: place(barcode, [
        ['FO60,60', 'N'],
        ['FO60,200', 'R'],
        ['FO450,60', 'I'],
        ['FO450,300', 'B'],
      ]),
      paper,
    },
    {
      say: `${isTurned ? 'All directions, placed' : 'Placed'} with \`^FT\`.`,
      zpl: place(barcode, [
        ['FT60,200', 'N'],
        ['FT60,400', 'R'],
        ['FT780,400', 'I'],
        ['FT600,780', 'B'],
      ]),
      paper,
    },
    {
      say: `${isTurned ? 'All directions, justified' : 'Justified'} to the right.`,
      zpl: place(barcode, [
        ['FO360,60,1', 'N'],
        ['FO160,300,1', 'R'],
        ['FO780,60,1', 'I'],
        ['FO780,300,1', 'B'],
      ]),
      paper,
    },
    ...(MORE[id] ?? []),
  ];
}
