import { label } from './label.mjs';

const FONT_FILE = 'E:TT0003M_.TTF';
const LONG_TEXT = 'Handle with care. Keep dry and store below 25 degrees.';

export default [
  {
    id: 'font',
    command: '^A',
    name: 'Font',
    format: '^Afo,h,w',
    summary: 'Sets the font and the size of one field.',
    when: 'Use it for each field that needs its own size. For one font everywhere, use `^CF`.',
    parts: {
      f: { name: 'f', text: 'The font: `0` can have any size. `A` to `H` are made of dots and grow in steps.' },
      o: { name: 'o', text: 'Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°.' },
      h: { name: 'h', text: 'Height in dots. 8 dots are 1 mm on this printer.' },
      w: { name: 'w', text: 'Width in dots. Without it, the font keeps its normal shape.' },
    },
    steps: [
      {
        say: 'Font 0, not turned, 50 dots high.',
        send: label('^FO50,50', '^A0N,50', '^FDZebra 123^FS'),
        point: ['f', 'h'],
      },
      {
        say: 'A height of 100 makes it twice as large.',
        send: label('^FO50,50', '^A0N,100', '^FDZebra 123^FS'),
        point: ['h'],
      },
      {
        say: 'A width of 50 makes it narrow.',
        send: label('^FO50,50', '^A0N,100,50', '^FDZebra 123^FS'),
        point: ['w'],
      },
      { say: 'Font D is made of dots.', send: label('^FO50,50', '^ADN,90,50', '^FDZebra 123^FS'), point: ['f'] },
      { say: '`R` turns the text by 90 degrees.', send: label('^FO50,50', '^A0R,60', '^FDZebra 123^FS'), point: ['o'] },
    ],
  },
  {
    id: 'font-file',
    command: '^A@',
    name: 'Font from a file',
    format: '^A@o,h,w,d:f.x',
    summary: 'Prints a field with a font that is stored in the printer.',
    when: 'Use it for the font of your brand, or for characters that the built-in fonts do not have.',
    parts: {
      o: { name: 'o', text: 'Orientation: `N`, `R`, `I` or `B`.' },
      h: { name: 'h', text: 'Height in dots.' },
      w: { name: 'w', text: 'Width in dots.' },
      file: { name: 'd:f.x', text: 'Drive, name and type of the font file. `^HW` lists the files.' },
      next: { name: 'No file', text: 'The field uses the file of the last `^A@`.' },
    },
    steps: [
      {
        say: 'This field uses a font from drive E.',
        send: label('^FO50,50', `^A@N,50,30,${FONT_FILE}`, '^FDFirst line^FS'),
        point: ['file'],
      },
      {
        say: 'The height and width work as in `^A`.',
        send: label('^FO50,50', `^A@N,100,60,${FONT_FILE}`, '^FDFirst line^FS'),
        point: ['h', 'w'],
      },
      {
        say: 'A second field does not have to name the file again.',
        send: label(
          '^FO50,50',
          `^A@N,100,60,${FONT_FILE}`,
          '^FDFirst line^FS',
          '^FO50,200',
          '^A@N,60,40',
          '^FDSecond line^FS'
        ),
        point: ['next'],
      },
      {
        say: 'Fonts that you store with `~DY` are printed too. Without one, the emulator prints another font.',
        point: ['file'],
      },
    ],
  },
  {
    id: 'default-font',
    command: '^CF',
    name: 'Change default font',
    format: '^CFf,h,w',
    summary: 'Sets the font for all following fields that have no `^A`.',
    when: 'Put it at the start of a label, so that you do not have to repeat the font in every field.',
    parts: {
      f: { name: 'f', text: 'The font, such as `0` or `A`.' },
      h: { name: 'h', text: 'Height in dots.' },
      w: { name: 'w', text: 'Width in dots.' },
      a: { name: '^A', text: 'Overrides the default font in one field.' },
    },
    steps: [
      {
        say: 'Both fields use the default font.',
        send: label('^CF0,40', '^FO50,40^FDName^FS', '^FO50,140^FDAddress^FS'),
        point: ['f', 'h'],
      },
      {
        say: 'Change the height once, and both get larger.',
        send: label('^CF0,80', '^FO50,40^FDName^FS', '^FO50,140^FDAddress^FS'),
        point: ['h'],
      },
      {
        say: '`^A` overrides it, but only in its own field.',
        send: label('^CF0,80', '^FO50,40^FDName^FS', '^FO50,140^A0N,40^FDAddress^FS'),
        point: ['a'],
      },
      {
        say: 'Another `^CF` counts for the fields after it.',
        send: label('^CF0,80', '^FO50,40^FDName^FS', '^CF0,50', '^FO50,140^FDAddress^FS', '^FO50,220^FDCity^FS'),
        point: ['f', 'h'],
      },
    ],
  },
  {
    id: 'font-letter',
    command: '^CW',
    name: 'Font identifier',
    format: '^CWa,d:f.x',
    summary: 'Gives a font file a letter, so that `^A` can use it.',
    when: 'Shorter than `^A@` when many fields use the same font file.',
    parts: {
      a: { name: 'a', text: 'The letter or digit for the font: `A` to `Z`, `0` to `9`.' },
      file: { name: 'd:f.x', text: 'Drive, name and type of the font file.' },
      use: { name: '^A', text: 'Uses the letter like any other font. It also counts for the labels after this one.' },
    },
    steps: [
      {
        say: 'Without `^CW`, the letter D is a font made of dots.',
        send: label('^FO50,50', '^ADN,72,40', '^FDTotal 25.00^FS'),
        point: ['use'],
      },
      {
        say: '`^CW` gives the letter D to a font file.',
        send: label(`^CWD,${FONT_FILE}`, '^FO50,50', '^ADN,72,40', '^FDTotal 25.00^FS'),
        point: ['a', 'file'],
      },
      {
        say: '`^CF` can use the letter too.',
        send: label(`^CWD,${FONT_FILE}`, '^CFD,72,40', '^FO50,50^FDTotal 25.00^FS', '^FO50,150^FDTax 4.75^FS'),
        point: ['use'],
      },
    ],
  },
  {
    id: 'field-block',
    command: '^FB',
    name: 'Field block',
    format: '^FBw,l,s,j,i',
    summary: 'Wraps a text into lines, and aligns them.',
    when: 'Use it for addresses and descriptions, or to centre a text on the label.',
    parts: {
      w: { name: 'w', text: 'Width of the block in dots.' },
      l: { name: 'l', text: 'Most lines. Further text prints over the last line.' },
      s: { name: 's', text: 'Dots to add between the lines.' },
      j: { name: 'j', text: '`L` left, `C` centre, `R` right, `J` both edges.' },
      i: { name: 'i', text: 'Indent of all lines but the first, in dots.' },
      br: { name: '\\&', text: 'Starts a new line in the text.' },
      hy: { name: '\\-', text: 'Where a word can be divided. The hyphen is only printed there.' },
      bs: { name: '\\\\', text: 'Prints one backslash.' },
    },
    steps: [
      {
        say: 'Without `^FB`, a long text runs off the label.',
        send: label('^FO50,50', '^A0N,45', `^FD${LONG_TEXT}^FS`),
      },
      {
        say: 'A block of 600 dots and 3 lines wraps it.',
        send: label('^FO50,50', '^A0N,45', '^FB600,3', `^FD${LONG_TEXT}^FS`),
        point: ['w', 'l'],
      },
      {
        say: 'Add 20 dots between the lines.',
        send: label('^FO50,50', '^A0N,45', '^FB600,3,20', `^FD${LONG_TEXT}^FS`),
        point: ['s'],
      },
      {
        say: '`C` centres the lines, and `R` would align them right.',
        send: label('^FO50,50', '^A0N,45', '^FB600,3,20,C', `^FD${LONG_TEXT}^FS`),
        point: ['j'],
      },
      {
        say: '`\\&` starts a new line where you want one.',
        send: label('^FO50,50', '^A0N,45', '^FB600,3,20,C', '^FDHandle with care.\\&Keep dry.^FS'),
        point: ['br'],
      },
    ],
  },
  {
    id: 'text-block',
    command: '^TB',
    name: 'Text block',
    format: '^TBo,w,h',
    summary: 'Wraps a text into lines, and cuts off what does not fit into the height.',
    when: 'Safer than `^FB` for texts of any length: they never print over themselves.',
    parts: {
      o: { name: 'o', text: 'Orientation: `N`, `R`, `I` or `B`.' },
      w: { name: 'w', text: 'Width of the block in dots.' },
      h: { name: 'h', text: 'Height of the block in dots. Lines below it are not printed.' },
      lt: { name: '<<>', text: 'Prints `<`. Other text between `<` and `>` is not printed.' },
    },
    steps: [
      {
        say: 'A block that is 600 dots wide and 250 high.',
        send: label('^FO50,50', '^A0N,45', '^TBN,600,250', `^FD${LONG_TEXT}^FS`),
        point: ['w', 'h'],
      },
      {
        say: 'Make it narrower, and the text takes more lines.',
        send: label('^FO50,50', '^A0N,45', '^TBN,400,250', `^FD${LONG_TEXT}^FS`),
        point: ['w'],
      },
      {
        say: 'With a height of 100, only two lines fit. The rest is cut off.',
        send: label('^FO50,50', '^A0N,45', '^TBN,400,100', `^FD${LONG_TEXT}^FS`),
        point: ['h'],
      },
    ],
  },
  {
    id: 'text-direction',
    command: '^FP',
    name: 'Field direction and spacing',
    format: '^FPd,g',
    summary: 'Prints the characters of a field below each other or backwards, or adds space between them.',
    when: 'Use it for a text down the side of a label, or to space out a heading.',
    parts: {
      d: { name: 'd', text: '`H` from left to right, `V` from top to bottom, `R` from right to left.' },
      g: { name: 'g', text: 'Dots to add between the characters.' },
    },
    steps: [
      { say: '`H` is the normal direction.', send: label('^FO350,40', '^A0N,60', '^FPH', '^FDZPL^FS'), point: ['d'] },
      {
        say: 'Add 30 dots between the characters.',
        send: label('^FO350,40', '^A0N,60', '^FPH,30', '^FDZPL^FS'),
        point: ['g'],
      },
      {
        say: '`V` puts them below each other.',
        send: label('^FO350,40', '^A0N,60', '^FPV,30', '^FDZPL^FS'),
        point: ['d'],
      },
      {
        say: '`R` goes from right to left.',
        send: label('^FO350,40', '^A0N,60', '^FPR,30', '^FDZPL^FS'),
        point: ['d'],
      },
    ],
  },
];
