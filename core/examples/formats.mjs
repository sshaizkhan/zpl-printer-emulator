import { HEART_GRAPHIC, label } from './label.mjs';

const FILE = { name: 'd:f.x', text: 'Drive, name and type. `R:` is the RAM. The type is always ZPL.' };

const ADDRESS = label('^DFR:ADDRESS.ZPL^FS', '^FO50,50^A0N,80^FN1^FS', '^FO50,160^A0N,50^FN2^FS');
const address = (...lines) => label('^XFR:ADDRESS.ZPL^FS', ...lines);

const BOX = label('^DFR:BOX.ZPL^FS', '^FO50,50^A0N,80^FN1^FS', '^FO50,150^BY3^BCN,150,N^FN1^FS');
const box = (number) => label('^XFR:BOX.ZPL^FS', `^FN1^FD${number}^FS`);

export default [
  {
    id: 'store-format',
    command: '^DF',
    name: 'Download format',
    format: '^DFd:f.x',
    summary: 'Stores a label in the printer instead of printing it.',
    when: 'Send a template once. For each label, you then only send the data.',
    zpl: `${ADDRESS}\n${address('^FN1^FDAnna Smith^FS', '^FN2^FDNew York^FS')}`,
    parts: {
      file: FILE,
      number: { name: '^FN', text: 'Takes the place of `^FD` where the data changes. Each has its number.' },
      recall: { name: '^XF', text: 'Prints the stored format.' },
    },
    steps: [
      {
        say: '`^DF` stores this label as ADDRESS.ZPL. Nothing is printed yet.',
        send: ADDRESS,
        labels: 0,
        point: ['file'],
      },
      { say: 'Where the data changes, it has `^FN` with a number.', point: ['number'] },
      {
        say: '`^XF` prints it, with the data for each number.',
        send: address('^FN1^FDAnna Smith^FS', '^FN2^FDNew York^FS'),
        point: ['recall', 'number'],
      },
      {
        say: 'The next label only needs its own data.',
        send: address('^FN1^FDJohn Miller^FS', '^FN2^FDChicago^FS'),
        point: ['number'],
      },
    ],
  },
  {
    id: 'field-number',
    command: '^FN',
    name: 'Field number',
    format: '^FNn"prompt"',
    summary: 'Marks a field that gets its data later.',
    when: 'Use it in a format that is stored with `^DF`, and again to send the data.',
    zpl: `${BOX}\n${box('BOX 42')}`,
    parts: {
      n: { name: 'n', text: 'Number from 0 to 9999. Fields with the same number get the same data.' },
      prompt: { name: 'prompt', text: 'What a keyboard on the printer asks for. The emulator ignores it.' },
    },
    steps: [
      { say: 'This format has a text and a barcode, both with number 1.', send: BOX, labels: 0, point: ['n'] },
      { say: 'Send the data for number 1 once. Both print it.', send: box('BOX 42'), point: ['n'] },
      { say: 'Other data, the same format.', send: box('BOX 43') },
    ],
  },
  {
    id: 'recall-format',
    command: '^XF',
    name: 'Recall format',
    format: '^XFd:f.x',
    summary: 'Prints a format that was stored with `^DF`.',
    when: 'The label can add fields of its own to the stored ones.',
    zpl: `${ADDRESS}\n${address('^FN1^FDAnna Smith^FS', '^FN2^FDNew York^FS')}`,
    parts: {
      file: { ...FILE, text: 'Drive, name and type. Without a drive, the printer searches all of them.' },
      data: { name: '^FN and ^FD', text: 'The data for each number. A field without any stays empty.' },
    },
    steps: [
      { say: 'First, store a format with two fields.', send: ADDRESS, labels: 0 },
      {
        say: 'Recall it by its name, and fill in both fields.',
        send: address('^FN1^FDAnna Smith^FS', '^FN2^FDNew York^FS'),
        point: ['file', 'data'],
      },
      {
        say: 'Add a field that is not in the stored format.',
        send: address('^FN1^FDAnna Smith^FS', '^FN2^FDNew York^FS', '^FO50,280^A0N,50^FDFragile^FS'),
      },
      {
        say: 'Without data for number 2, this field stays empty.',
        send: address('^FN1^FDAnna Smith^FS', '^FO50,280^A0N,50^FDFragile^FS'),
        point: ['data'],
      },
    ],
  },
  {
    id: 'delete-object',
    command: '^ID',
    name: 'Object delete',
    format: '^IDd:f.x',
    summary: 'Deletes stored formats and graphics.',
    when: 'Send `^XA^IDR:*.*^FS^XZ` before a test, so that nothing is left from the one before it.',
    zpl: '^XA^IDR:HEART.GRF^FS^XZ',
    parts: {
      drive: { name: 'd', text: 'Drive. Without it, the RAM, `R:`.' },
      file: { name: 'f.x', text: 'Name and type. `*` stands for any text, so `*.ZPL` is every format.' },
      all: { name: '^EG', text: 'Deletes every graphic in the RAM.' },
    },
    steps: [
      { say: 'Store a heart, and print it.', send: `${HEART_GRAPHIC}\n${label('^FO50,50', '^XGR:HEART.GRF,4,4^FS')}` },
      {
        say: 'Now delete it. This prints nothing.',
        send: '^XA^IDR:HEART.GRF^FS^XZ',
        labels: 0,
        point: ['drive', 'file'],
      },
      {
        say: 'Many programs do all three each time: store, print and delete.',
        send: `${HEART_GRAPHIC}\n${label('^FO50,50', '^XGR:HEART.GRF,4,4^FS')}\n^XA^IDR:HEART.GRF^FS^XZ`,
        point: ['file'],
      },
    ],
  },
  {
    id: 'print-quantity',
    command: '^PQ',
    name: 'Print quantity',
    format: '^PQq,p,r,o',
    summary: 'Prints several copies of a label.',
    when: 'Faster than sending the same label many times. The emulator prints up to 1000 copies.',
    parts: {
      q: { name: 'q', text: 'Number of labels.' },
      p: { name: 'p', text: 'Pause after this many labels. 0 is never.' },
      r: { name: 'r', text: 'Labels with the same serial number, if there is an `^SN` or `^SF`.' },
      o: { name: 'o', text: '`Y` does not pause. A printer with a cutter then only cuts.' },
      resume: { name: '~PS', text: 'Ends the pause.' },
    },
    steps: [
      {
        say: '`^PQ3` prints three labels.',
        send: label('^FO50,60^A0N,100', '^FDBOX^FS', '^PQ3'),
        labels: 3,
        point: ['q'],
      },
      {
        say: 'With `^SN`, each one gets the next number.',
        send: label('^FO50,60^A0N,100', '^SNBOX0001,1,Y^FS', '^PQ3'),
        labels: 3,
        point: ['q'],
      },
      {
        say: 'Two labels for each number, four in all.',
        send: label('^FO50,60^A0N,100', '^SNBOX0001,1,Y^FS', '^PQ4,0,2'),
        labels: 4,
        point: ['r'],
      },
      {
        say: 'Pause after two of the four labels, for example to take them away.',
        send: label('^FO50,60^A0N,100', '^SNBOX0001,1,Y^FS', '^PQ4,2'),
        labels: 2,
        point: ['p'],
      },
      { say: '`~PS` prints the others.', send: '~PS', labels: 2, point: ['resume'] },
    ],
  },
];
