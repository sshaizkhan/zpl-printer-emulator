import { label } from './label.mjs';

const TEXT = '^FO50,50^A0N,70^FDThis way up^FS';
const FRAME = '^FO20,20^GB450,130,4^FS';

export default [
  {
    id: 'barcode-defaults',
    command: '^BY',
    name: 'Bar code field default',
    format: '^BYw,r,h',
    summary: 'Sets the width of the bars and the height for all following barcodes.',
    when: 'If a scanner has trouble with a barcode, make its bars wider here.',
    parts: {
      w: { name: 'w', text: 'Width of the narrowest bar in dots, from 1 to 10. 2 without `^BY`.' },
      r: { name: 'r', text: 'How many times wider a wide bar is, from 2.0 to 3.0. Code 128 and EAN ignore it.' },
      h: { name: 'h', text: 'Height for barcodes that have none of their own.' },
    },
    steps: [
      { say: 'The narrowest bar is 2 dots wide.', send: label('^BY2,3,100', '^FO50,50^B3N^FD12345^FS'), point: ['w'] },
      {
        say: 'With 4 dots, the whole barcode is twice as wide.',
        send: label('^BY4,3,100', '^FO50,50^B3N^FD12345^FS'),
        point: ['w'],
      },
      {
        say: 'A smaller ratio makes the wide bars narrower.',
        send: label('^BY4,2,100', '^FO50,50^B3N^FD12345^FS'),
        point: ['r'],
      },
      { say: 'And the last value is the height.', send: label('^BY4,2,250', '^FO50,50^B3N^FD12345^FS'), point: ['h'] },
    ],
  },
  {
    id: 'label-home',
    command: '^LH',
    name: 'Label home',
    format: '^LHx,y',
    summary: 'Sets the point that all positions of the label are counted from.',
    when: 'Move everything at once, for example away from a logo that is already on the paper.',
    parts: {
      x: { name: 'x', text: 'Dots from the left edge.' },
      y: { name: 'y', text: 'Dots from the top edge.' },
      first: {
        name: 'Before the fields',
        text: 'Put it before the first `^FO`. The printer keeps it for the next labels.',
      },
    },
    steps: [
      { say: 'Positions count from the upper left corner.', send: label('^LH0,0', TEXT, FRAME), point: ['x', 'y'] },
      { say: 'Move everything 300 dots to the right.', send: label('^LH300,0', TEXT, FRAME), point: ['x'] },
      { say: 'And 200 dots down. The fields did not change.', send: label('^LH300,200', TEXT, FRAME), point: ['y'] },
      { say: 'Set it back to 0,0, or the printer keeps it.', send: label('^LH0,0', TEXT, FRAME), point: ['first'] },
    ],
  },
  {
    id: 'label-shift',
    command: '^LS',
    name: 'Label shift',
    format: '^LSa',
    summary: 'Moves everything on the label to the left or right.',
    when: 'Corrects a printer whose paper is a little to one side.',
    parts: { a: { name: 'a', text: 'Dots to move to the left. A negative number moves to the right.' } },
    steps: [
      { say: 'No shift.', send: label('^LS0', '^FO200,50^A0N,70^FDHello^FS'), point: ['a'] },
      { say: '150 dots to the left.', send: label('^LS150', '^FO200,50^A0N,70^FDHello^FS'), point: ['a'] },
      {
        say: 'A negative number moves to the right.',
        send: label('^LS-150', '^FO200,50^A0N,70^FDHello^FS'),
        point: ['a'],
      },
    ],
  },
  {
    id: 'label-top',
    command: '^LT',
    name: 'Label top',
    format: '^LTx',
    summary: 'Moves everything on the label up or down, by up to 120 dots.',
    when: 'Corrects a printer that prints a little too high or too low.',
    parts: { x: { name: 'x', text: 'Dots to move down, from -120 to 120. A negative number moves up.' } },
    steps: [
      { say: 'No change.', send: label('^LT0', '^FO50,150^A0N,70^FDHello^FS'), point: ['x'] },
      { say: '100 dots down.', send: label('^LT100', '^FO50,150^A0N,70^FDHello^FS'), point: ['x'] },
      { say: 'A negative number moves up.', send: label('^LT-100', '^FO50,150^A0N,70^FDHello^FS'), point: ['x'] },
    ],
  },
  {
    id: 'label-reverse',
    command: '^LR',
    name: 'Label reverse print',
    format: '^LRa',
    summary: 'Prints all following fields in the opposite colour of what is below them.',
    when: 'Use it for a label with much white text on black. For one field, use `^FR`.',
    parts: {
      a: { name: 'a', text: '`Y` on, `N` off.' },
      after: {
        name: 'Following fields',
        text: 'Fields before it do not change. Turn it off again after the last one.',
      },
    },
    steps: [
      {
        say: 'Two black texts on a black area. Nothing can be read.',
        send: label(
          '^FO50,50^GB500,220,220^FS',
          '^LRN',
          '^FO90,80^A0N,70^FDExpress^FS',
          '^FO90,170^A0N,70^FDBerlin^FS'
        ),
      },
      {
        say: '`^LRY` turns both of them white.',
        send: label(
          '^FO50,50^GB500,220,220^FS',
          '^LRY',
          '^FO90,80^A0N,70^FDExpress^FS',
          '^FO90,170^A0N,70^FDBerlin^FS',
          '^LRN'
        ),
        point: ['a', 'after'],
      },
      { say: 'Turn it off at the end. The printer keeps it for the next label.', point: ['after'] },
    ],
  },
  {
    id: 'units',
    command: '^MU',
    name: 'Set units of measurement',
    format: '^MUa,b,c',
    summary: 'Lets you write positions and sizes in millimetres or inches instead of dots.',
    when: 'The same ZPL then has the same size on printers with 203, 300 and 600 dpi.',
    parts: {
      a: { name: 'a', text: '`D` dots, `M` millimetres, `I` inches.' },
      density: {
        name: 'b, c',
        text: 'For ZPL that was made for another density: `^MUD,150,300` doubles all lengths in dots.',
      },
      back: { name: 'Back to dots', text: 'A real printer keeps the unit. Set it back with `^MUD`.' },
    },
    steps: [
      {
        say: 'In dots, this box is 400 wide and 200 high.',
        send: label('^MUD', '^FO40,40', '^GB400,200,8^FS'),
        point: ['a'],
      },
      {
        say: 'In millimetres, it is 50 wide and 25 high.',
        send: label('^MUM', '^FO5,5', '^GB50,25,1^FS', '^MUD'),
        point: ['a'],
      },
      {
        say: 'In inches, it can be 3 wide and 1.5 high.',
        send: label('^MUI', '^FO0.2,0.2', '^GB3,1.5,0.04^FS', '^MUD'),
        point: ['a'],
      },
      { say: '`^MUD` at the end goes back to dots.', point: ['back'] },
    ],
  },
  {
    id: 'mirror',
    command: '^PM',
    name: 'Print mirror image',
    format: '^PMa',
    summary: 'Prints the label as in a mirror.',
    when: 'Use it for labels that are read through glass from behind.',
    parts: {
      a: { name: 'a', text: '`Y` mirrored, `N` normal.' },
      back: { name: 'Back to normal', text: 'The printer keeps it for the next labels. Set it back with `^PMN`.' },
    },
    steps: [
      { say: 'The normal label.', send: label('^PMN', TEXT, '^FO50,170^BY3^BCN,120,N^FD12345^FS'), point: ['a'] },
      {
        say: '`Y` mirrors everything, left to right.',
        send: label('^PMY', TEXT, '^FO50,170^BY3^BCN,120,N^FD12345^FS'),
        point: ['a'],
      },
      {
        say: 'Do not forget to turn it off again.',
        send: label('^PMN', TEXT, '^FO50,170^BY3^BCN,120,N^FD12345^FS'),
        point: ['back'],
      },
    ],
  },
  {
    id: 'print-orientation',
    command: '^PO',
    name: 'Print orientation',
    format: '^POa',
    summary: 'Turns the whole label upside down.',
    when: 'Use it when labels come out the wrong way round for the person or machine that applies them.',
    parts: {
      a: { name: 'a', text: '`N` normal, `I` upside down.' },
      back: { name: 'Back to normal', text: 'The printer keeps it for the next labels. Set it back with `^PON`.' },
    },
    steps: [
      { say: 'The normal label.', send: label('^PON', TEXT, '^FO50,170^BY3^BCN,120,N^FD12345^FS'), point: ['a'] },
      {
        say: '`I` turns everything by 180 degrees.',
        send: label('^POI', TEXT, '^FO50,170^BY3^BCN,120,N^FD12345^FS'),
        point: ['a'],
      },
      {
        say: 'Turn it back for the next label.',
        send: label('^PON', TEXT, '^FO50,170^BY3^BCN,120,N^FD12345^FS'),
        point: ['back'],
      },
    ],
  },
  {
    id: 'print-width',
    command: '^PW',
    name: 'Print width',
    format: '^PWa',
    summary: 'Sets how wide the printer prints. What does not fit is cut off.',
    when: 'Set it when the paper is narrower than the printer, or when the right side of a label is missing.',
    parts: { a: { name: 'a', text: 'Width in dots. 4 inches at 8 dots per mm are 812.' } },
    steps: [
      {
        say: 'The full width: 812 dots.',
        send: label('^PW812', '^FO20,50^GB760,150,4^FS', '^FO50,90^A0N,70^FDA text for the full width^FS'),
        point: ['a'],
      },
      {
        say: 'With 500 dots, the text does not fit any more. The rest is cut off.',
        send: label('^PW500', '^FO20,50^GB760,150,4^FS', '^FO50,90^A0N,70^FDA text for the full width^FS'),
        point: ['a'],
      },
      {
        say: 'Set it to the width of your paper.',
        send: label('^PW812', '^FO20,50^GB760,150,4^FS', '^FO50,90^A0N,70^FDA text for the full width^FS'),
        point: ['a'],
      },
    ],
  },
  {
    id: 'label-length',
    command: '^LL',
    name: 'Label length',
    format: '^LLy,x',
    summary: 'Sets how long a label is on continuous paper.',
    when: 'Continuous paper has no gaps, so only `^LL` tells the printer where a label ends.',
    parts: {
      y: { name: 'y', text: 'Length in dots. 1 inch at 8 dots per mm is 203. Put it before the first `^FS`.' },
      x: { name: 'x', text: '`Y` also sets the length on paper with separate labels, `N` does not.' },
      kind: { name: '^MN', text: '`^MNN` is continuous paper, `^MNY` paper with separate labels.' },
    },
    steps: [
      {
        say: '`^MNN` is continuous paper, and `^LL203` makes this label 1 inch long.',
        send: label('^MNN^LL203', '^FO50,60^A0N,80^FDShort^FS'),
        point: ['kind', 'y'],
      },
      {
        say: 'With 508 dots, the next one is 2.5 inches long.',
        send: label('^MNN^LL508', '^FO50,60^A0N,80^FDLong^FS'),
        point: ['y'],
      },
      { say: 'The length stays, until another `^LL` changes it.', send: label('^FO50,60^A0N,80^FDStill long^FS') },
      {
        say: 'Separate labels have a fixed length, so here `^LL203` does not count.',
        send: label('^MNY^LL203', '^FO50,60^A0N,80^FDOne label^FS'),
        point: ['kind'],
      },
    ],
  },
  {
    id: 'media-tracking',
    command: '^MN',
    name: 'Media tracking',
    format: '^MNa',
    summary: 'Tells the printer which kind of paper is loaded.',
    when: 'Use it with `^LL`. If it does not match the paper, a real printer feeds too much or reports paper out.',
    parts: {
      n: { name: 'N', text: 'Continuous paper. `^LL` sets the length of each label.' },
      y: { name: 'Y or W', text: 'Separate labels with gaps between them.' },
      m: { name: 'M', text: 'Separate labels with black marks on the back.' },
    },
    steps: [
      {
        say: 'Continuous paper: the label is as long as `^LL` says.',
        send: label('^MNN^LL250', '^FO50,60^A0N,80^FDReceipt^FS'),
        point: ['n'],
      },
      {
        say: 'Labels with gaps: the printer feeds to the next gap.',
        send: label('^MNY', '^FO50,60^A0N,80^FDLabel^FS'),
        point: ['y'],
      },
      {
        say: 'With black marks, it feeds to the next mark.',
        send: label('^MNM', '^FO50,60^A0N,80^FDTag^FS'),
        point: ['m'],
      },
      {
        say: 'Set it back to the paper that you use.',
        send: label('^MNY', '^FO50,60^A0N,80^FDLabel^FS'),
        point: ['y'],
      },
    ],
  },
];
