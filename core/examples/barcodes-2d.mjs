import { label, ORIENTATION } from './label.mjs';

const TEXT = 'ZPL Printer Emulator';
const barcode = (command, data = TEXT) => label('^FO60,50', command, `^FD${data}^FS`);

export default [
  {
    id: 'qr-code',
    command: '^BQ',
    name: 'QR Code',
    format: '^BQa,b,c',
    summary: 'The code that every phone can read.',
    when: 'Use it for web addresses, or for more data than fits into a barcode.',
    parts: {
      a: { name: 'a', text: 'Orientation: always `N`.' },
      b: { name: 'b', text: 'Model: `2` is the usual one.' },
      c: { name: 'c', text: 'Size of one square in dots, from 1 to 10.' },
      level: {
        name: 'QA,',
        text: 'Before the data. The first letter is the error correction: `L` least, `M`, `Q`, `H` most.',
      },
      auto: { name: 'A', text: 'The second letter: the printer chooses how to encode the data.' },
    },
    steps: [
      { say: 'A QR Code with squares of 5 dots.', send: barcode('^BQN,2,5', 'QA,https://example.com'), point: ['c'] },
      { say: '`QA,` before the data is needed. It is not part of the code.', point: ['level', 'auto'] },
      { say: 'Make the squares 9 dots large.', send: barcode('^BQN,2,9', 'QA,https://example.com'), point: ['c'] },
      {
        say: '`H` still scans when almost a third is dirty, but needs more squares.',
        send: barcode('^BQN,2,9', 'HA,https://example.com'),
        point: ['level'],
      },
    ],
  },
  {
    id: 'data-matrix',
    command: '^BX',
    name: 'Data Matrix',
    format: '^BXo,h,s,c,r',
    summary: 'A very small code for a lot of data.',
    when: 'Use it on small parts, medicine and electronics.',
    parts: {
      o: ORIENTATION,
      h: { name: 'h', text: 'Size of one square in dots.' },
      s: { name: 's', text: 'Quality: always use `200`. The others are outdated.' },
      c: { name: 'c, r', text: 'Columns and rows. Without them, the printer takes the smallest code.' },
    },
    steps: [
      { say: 'Squares of 5 dots, and quality 200.', send: barcode('^BXN,5,200'), point: ['h', 's'] },
      { say: 'Make the squares larger.', send: barcode('^BXN,10,200'), point: ['h'] },
      { say: 'Ask for 32 columns and rows.', send: barcode('^BXN,10,200,32,32'), point: ['c'] },
      { say: 'More data needs more squares.', send: barcode('^BXN,10,200', `${TEXT}. More data needs more squares.`) },
    ],
  },
  {
    id: 'pdf417',
    command: '^B7',
    name: 'PDF417',
    format: '^B7o,h,s,c,r,t',
    summary: 'A stack of short barcodes that holds up to about 1,800 characters.',
    when: 'Used on ID cards, boarding passes and transport documents.',
    parts: {
      o: ORIENTATION,
      h: { name: 'h', text: 'Height of a row in dots.' },
      s: { name: 's', text: 'Error correction, from 1 to 8. Higher is safer and larger.' },
      c: { name: 'c, r', text: 'Columns from 1 to 30, and rows from 3 to 90.' },
      t: { name: 't', text: '`Y` leaves out the right edge, to save space.' },
    },
    steps: [
      {
        say: 'Rows of 8 dots, error correction 2, and 3 columns.',
        send: barcode('^B7N,8,2,3'),
        point: ['h', 's', 'c'],
      },
      { say: 'Higher rows are easier to scan.', send: barcode('^B7N,16,2,3'), point: ['h'] },
      { say: 'With 6 columns, it gets wide and flat.', send: barcode('^B7N,16,2,6'), point: ['c'] },
      { say: 'Error correction 4 adds more rows.', send: barcode('^B7N,16,4,6'), point: ['s'] },
    ],
  },
  {
    id: 'micro-pdf417',
    command: '^BF',
    name: 'MicroPDF417',
    format: '^BFo,h,m',
    summary: 'A small PDF417.',
    when: 'Use it where a PDF417 does not fit.',
    parts: {
      o: ORIENTATION,
      h: { name: 'h', text: 'Height of a row in dots.' },
      m: { name: 'm', text: 'Mode from 0 to 33: how many columns and rows it has, and how much fits in.' },
    },
    steps: [
      { say: 'Mode 7 has one column and many rows.', send: barcode('^BFN,6,7', 'ABC123'), point: ['h', 'm'] },
      { say: 'Mode 13 has two columns.', send: barcode('^BFN,6,13', 'ABC123'), point: ['m'] },
      { say: 'Higher rows are easier to scan.', send: barcode('^BFN,10,13', 'ABC123'), point: ['h'] },
    ],
  },
  {
    id: 'aztec',
    command: '^B0',
    name: 'Aztec',
    format: '^B0a,b,c,d',
    summary: 'A square code with a target in its centre. `^BO` is the same command.',
    when: 'Used on train and plane tickets. It needs no empty edge around it.',
    parts: {
      a: { name: 'a', text: 'Orientation: `N`, `R`, `I` or `B`.' },
      b: { name: 'b', text: 'Size of one square in dots, from 1 to 10.' },
      c: { name: 'c', text: '`Y` if the data has codes for other character sets.' },
      d: { name: 'd', text: 'Error correction in percent, from `1` to `99`, or a fixed size from `101`.' },
    },
    steps: [
      { say: 'Squares of 5 dots.', send: barcode('^B0N,5'), point: ['b'] },
      { say: 'Make them larger.', send: barcode('^B0N,9'), point: ['b'] },
      { say: 'More error correction needs more squares.', send: barcode('^B0N,9,N,60'), point: ['d'] },
      { say: '`^BO`, with the letter O, does the same.', send: barcode('^BON,9,N,60') },
    ],
  },
  {
    id: 'maxicode',
    command: '^BD',
    name: 'MaxiCode',
    format: '^BDm,n,t',
    summary: 'A code of small hexagons with a target in its centre. It always has the same size.',
    when: 'UPS uses it to sort parcels.',
    parts: {
      m: { name: 'm', text: 'Mode: `2` and `3` hold a postcode and a shipment, `4` any text.' },
      n: { name: 'n, t', text: 'Number of this code, and how many there are, when the data is split over several.' },
      size: { name: 'Size', text: 'About 1 x 1 inch. It cannot be changed.' },
    },
    steps: [
      { say: 'Mode 4 holds any text of up to 93 characters.', send: barcode('^BD4'), point: ['m'] },
      {
        say: 'Another text changes the hexagons, but not the size.',
        send: barcode('^BD4', 'Another text'),
        point: ['size'],
      },
      {
        say: 'Mode 2 is for parcels in the USA: service class, country and postcode, then the shipment.',
        send: label('^FO60,50', '^BD2', '^FH^FD002840100450000_5B)>_1E01_1D961Z12345678_1DUPSN_1E_04^FS'),
        point: ['m'],
      },
    ],
  },
  {
    id: 'gs1-databar',
    command: '^BR',
    name: 'GS1 DataBar',
    format: '^BRo,t,m,s,h',
    summary: 'A small barcode for an article number, and more in its larger kinds.',
    when: 'Used on fruit, coupons and fresh food.',
    parts: {
      o: ORIENTATION,
      t: {
        name: 't',
        text: 'Kind: `1` normal, `2` truncated, `3` stacked, `4` stacked omnidirectional, `5` limited, `6` expanded.',
      },
      m: { name: 'm', text: 'Width of the narrowest bar in dots, from 1 to 10.' },
      s: { name: 's', text: 'Height of the line between two rows: `1` or `2`.' },
      h: { name: 'h', text: 'Height of the bars in dots.' },
    },
    steps: [
      { say: 'The normal kind, with 13 digits.', send: barcode('^BRN,1,4,1,120', '0950110153000'), point: ['t'] },
      { say: 'Make the bars wider.', send: barcode('^BRN,1,6,1,120', '0950110153000'), point: ['m'] },
      {
        say: 'Kind 2 is lower. It saves space, but is harder to scan.',
        send: barcode('^BRN,2,6,1,120', '0950110153000'),
        point: ['t'],
      },
      {
        say: 'Kind 5 is narrower, for small products.',
        send: barcode('^BRN,5,6,1,120', '0950110153000'),
        point: ['t'],
      },
      {
        say: 'Kind 6 holds more than the number, such as a date or weight.',
        send: barcode('^BRN,6,4,2,100', '0109501101530003'),
        point: ['t'],
      },
    ],
  },
  {
    id: 'codablock',
    command: '^BB',
    name: 'CODABLOCK',
    format: '^BBo,h,s,c,r,m',
    summary: 'A long barcode, cut into rows that are stacked.',
    when: 'Used in German health care, and where a long barcode does not fit.',
    parts: {
      o: ORIENTATION,
      h: { name: 'h', text: 'Height of a row in dots.' },
      s: { name: 's', text: '`Y` adds check characters.' },
      c: { name: 'c, r', text: 'Characters in a row, and rows.' },
      m: { name: 'm', text: 'Kind: `A` for Code 39, `F` for Code 128, `E` for Code 128 with GS1.' },
    },
    steps: [
      { say: 'Rows of 30 dots, with 16 characters in each.', send: barcode('^BBN,30,Y,16,,F'), point: ['h', 'c'] },
      { say: 'With 10 characters in a row, there are more rows.', send: barcode('^BBN,30,Y,10,,F'), point: ['c'] },
      { say: 'Higher rows are easier to scan.', send: barcode('^BBN,45,Y,10,,F'), point: ['h'] },
    ],
  },
  {
    id: 'code-49',
    command: '^B4',
    name: 'Code 49',
    format: '^B4o,h,f,m',
    summary: 'The first stacked barcode, with 2 to 8 rows.',
    when: 'Only for old systems that need it.',
    parts: {
      o: ORIENTATION,
      h: { name: 'h', text: 'Height of a row, as a multiple of the narrowest bar.' },
      f: { name: 'f', text: 'Text: `N` none, `A` above, `B` below.' },
      m: { name: 'm', text: 'Kind of data. `A` lets the printer choose.' },
    },
    steps: [
      {
        say: 'A Code 49 with rows of 10 times the narrowest bar.',
        send: label('^FO60,50^BY3', '^B4N,10,N,A', '^FD12345ABCDE^FS'),
        point: ['h'],
      },
      {
        say: 'Higher rows are easier to scan.',
        send: label('^FO60,50^BY3', '^B4N,20,N,A', '^FD12345ABCDE^FS'),
        point: ['h'],
      },
      {
        say: '`B` prints the text below.',
        send: label('^FO60,50^BY3', '^B4N,20,B,A', '^FD12345ABCDE^FS'),
        point: ['f'],
      },
    ],
  },
  {
    id: 'tlc39',
    command: '^BT',
    name: 'TLC39',
    format: '^BTo,w1,r1,h1,w2,h2',
    summary: 'A Code 39 with a MicroPDF417 above it.',
    when: 'Used for telecommunications equipment.',
    parts: {
      o: ORIENTATION,
      w1: { name: 'w1, r1, h1', text: 'Code 39: width of the narrowest bar, ratio and height.' },
      w2: { name: 'w2, h2', text: 'MicroPDF417: width of the narrowest bar, and height of a row.' },
      data: {
        name: 'Data',
        text: '6 digits for the Code 39, then a comma, then a serial number and more for the MicroPDF417.',
      },
    },
    steps: [
      { say: 'Only 6 digits: that is just the Code 39.', send: barcode('^BTN,3,2,100,3,6', '123456'), point: ['data'] },
      {
        say: 'What follows the comma goes into the code above.',
        send: barcode('^BTN,3,2,100,3,6', '123456,ABCD12345678901234'),
        point: ['data', 'w2'],
      },
      {
        say: 'Make the Code 39 higher.',
        send: barcode('^BTN,3,2,180,3,6', '123456,ABCD12345678901234'),
        point: ['w1'],
      },
    ],
  },
];
