import { ABOVE, label, LINE, ORIENTATION } from './label.mjs';

const barcode = (command, data) => label('^FO60,80^BY3', command, `^FD${data}^FS`);
const HEIGHT = { name: 'h', text: 'Height of the long bars in dots.' };

export default [
  {
    id: 'postal',
    command: '^BZ',
    name: 'POSTNET, Planet and USPS Intelligent Mail',
    format: '^BZo,h,f,g,t',
    summary: 'The barcodes of the US Postal Service.',
    when: 'Use Intelligent Mail for letters in the USA. The other two are no longer used.',
    parts: {
      o: ORIENTATION,
      h: HEIGHT,
      f: LINE,
      g: ABOVE,
      t: { name: 't', text: 'Kind: `0` POSTNET, `1` Planet, `3` Intelligent Mail.' },
    },
    steps: [
      { say: 'Kind 0 is POSTNET, here with a ZIP+4 code.', send: barcode('^BZN,60,Y,N,0', '100011234'), point: ['t'] },
      {
        say: 'Kind 1 is Planet: long and short bars change places.',
        send: barcode('^BZN,60,Y,N,1', '10001123456'),
        point: ['t'],
      },
      {
        say: 'Kind 3 is Intelligent Mail. It takes 20 digits, and the ZIP code after them.',
        send: barcode('^BZN,60,Y,N,3', '0123456709498765432101234567891'),
        point: ['t'],
      },
      { say: 'Make it higher.', send: barcode('^BZN,100,Y,N,3', '0123456709498765432101234567891'), point: ['h'] },
    ],
  },
  {
    id: 'planet',
    command: '^B5',
    name: 'Planet',
    format: '^B5o,h,f,g',
    summary: 'An old barcode of the US Postal Service to track letters.',
    when: 'Only for old systems. For letters today, use `^BZ` with Intelligent Mail.',
    parts: {
      o: ORIENTATION,
      h: HEIGHT,
      f: LINE,
      g: ABOVE,
      data: { name: 'Data', text: '11 or 13 digits. The printer adds a check digit.' },
    },
    steps: [
      { say: 'A Planet barcode with 11 digits.', send: barcode('^B5N,60', '12345678901'), point: ['data'] },
      { say: 'Make it higher.', send: barcode('^B5N,100', '12345678901'), point: ['h'] },
      { say: '`Y` prints the digits below.', send: barcode('^B5N,100,Y', '12345678901'), point: ['f'] },
    ],
  },
];
