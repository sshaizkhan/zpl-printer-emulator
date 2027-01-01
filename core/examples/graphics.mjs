import { HEART_GRAPHIC, HEART_ROWS, label } from './label.mjs';

const withHeart = (...lines) => `${HEART_GRAPHIC}\n${label(...lines)}`;
const heart = (size) => label('^FO50,50', `^XGR:HEART.GRF,${size},${size}^FS`);

const FORM = label(
  '^FO30,30^GB700,220,4^FS',
  '^FO30,30^GB700,70,70^FS',
  '^FO60,45^A0N,50^FR^FDShip to^FS',
  '^ISR:FORM.GRF,N^FS'
);

const SMALL_HEART = '~DYR:HEART,A,G,8,1,66FFFFFF7E3C1800';

const COLOUR = { name: 'c', text: '`B` black or `W` white.' };
const THICKNESS = { name: 't', text: 'Thickness of the line in dots.' };

export default [
  {
    id: 'box',
    command: '^GB',
    name: 'Graphic box',
    format: '^GBw,h,t,c,r',
    summary: 'Draws a box, a line or a filled area.',
    when: 'Use it for frames, for lines between the parts of a label, and for black bars.',
    parts: {
      w: { name: 'w', text: 'Width in dots.' },
      h: { name: 'h', text: 'Height in dots.' },
      t: THICKNESS,
      c: COLOUR,
      r: { name: 'r', text: 'Rounded corners, from 0 to 8.' },
    },
    steps: [
      {
        say: 'A box, 500 dots wide and 200 high, with a thin line.',
        send: label('^FO50,50', '^GB500,200,3^FS'),
        point: ['w', 'h', 't'],
      },
      { say: 'A thicker line grows to the inside.', send: label('^FO50,50', '^GB500,200,20^FS'), point: ['t'] },
      {
        say: 'As thick as the box is high: now it is filled.',
        send: label('^FO50,50', '^GB500,200,200^FS'),
        point: ['t'],
      },
      { say: 'The last value rounds the corners.', send: label('^FO50,50', '^GB500,200,6,B,4^FS'), point: ['r'] },
      {
        say: 'For a line, make the box as high as its line is thick.',
        send: label('^FO50,50', '^GB500,4,4^FS'),
        point: ['h'],
      },
    ],
  },
  {
    id: 'circle',
    command: '^GC',
    name: 'Graphic circle',
    format: '^GCd,t,c',
    summary: 'Draws a circle.',
    when: 'Use it for marks that people have to find quickly.',
    parts: { d: { name: 'd', text: 'Diameter in dots.' }, t: THICKNESS, c: COLOUR },
    steps: [
      { say: 'A circle with a diameter of 150 dots.', send: label('^FO50,50', '^GC150,4^FS'), point: ['d', 't'] },
      { say: 'Make it twice as large.', send: label('^FO50,50', '^GC300,4^FS'), point: ['d'] },
      { say: 'And its line thicker.', send: label('^FO50,50', '^GC300,30^FS'), point: ['t'] },
      { say: 'With half the diameter or more, it is filled.', send: label('^FO50,50', '^GC300,150^FS'), point: ['t'] },
    ],
  },
  {
    id: 'diagonal',
    command: '^GD',
    name: 'Graphic diagonal line',
    format: '^GDw,h,t,c,o',
    summary: 'Draws a diagonal line from corner to corner of a box.',
    when: 'Two of them cross something out.',
    parts: {
      w: { name: 'w', text: 'Width of the box in dots.' },
      h: { name: 'h', text: 'Height of the box in dots.' },
      t: THICKNESS,
      c: COLOUR,
      o: { name: 'o', text: '`R` leans to the right like /, `L` to the left like \\.' },
    },
    steps: [
      {
        say: 'A line that leans to the right.',
        send: label('^FO50,50', '^GD300,300,6,B,R^FS'),
        point: ['w', 'h', 'o'],
      },
      { say: '`L` leans to the left.', send: label('^FO50,50', '^GD300,300,6,B,L^FS'), point: ['o'] },
      { say: 'A wider box makes the line flatter.', send: label('^FO50,50', '^GD600,300,6,B,L^FS'), point: ['w'] },
      {
        say: 'Both together make a cross.',
        send: label('^FO50,50', '^GD600,300,6,B,L^FS', '^FO50,50', '^GD600,300,6,B,R^FS'),
        point: ['o'],
      },
    ],
  },
  {
    id: 'ellipse',
    command: '^GE',
    name: 'Graphic ellipse',
    format: '^GEw,h,t,c',
    summary: 'Draws an ellipse.',
    when: 'Use it to circle a text that is wider than high.',
    parts: {
      w: { name: 'w', text: 'Width in dots.' },
      h: { name: 'h', text: 'Height in dots.' },
      t: THICKNESS,
      c: COLOUR,
    },
    steps: [
      { say: 'An ellipse, 500 dots wide and 200 high.', send: label('^FO50,50', '^GE500,200,4^FS'), point: ['w', 'h'] },
      { say: 'Make it narrower than high.', send: label('^FO50,50', '^GE150,200,4^FS'), point: ['w'] },
      {
        say: 'The same width and height make a circle.',
        send: label('^FO50,50', '^GE200,200,4^FS'),
        point: ['w', 'h'],
      },
      { say: 'And with a thicker line.', send: label('^FO50,50', '^GE200,200,25^FS'), point: ['t'] },
    ],
  },
  {
    id: 'image',
    command: '^GF',
    name: 'Graphic field',
    format: '^GFa,b,c,d,data',
    summary: 'Prints an image that is part of the label.',
    when: 'Use it for a logo that is on one kind of label only. Software usually makes the data from an image file.',
    parts: {
      a: { name: 'a', text: '`A`: the data is hexadecimal text.' },
      b: { name: 'b, c', text: 'Bytes to send, and bytes of the whole image: here 9 x 64 = 576.' },
      d: { name: 'd', text: 'Bytes in a row. 9 bytes are 72 dots.' },
      data: { name: 'data', text: 'Two digits are 8 dots: `FF` black, `00` white.' },
      colon: { name: ':', text: 'Repeats the row before it.' },
    },
    steps: [
      {
        say: 'Each line of data is a row of the heart. The colons repeat it 7 times.',
        send: label('^FO50,50', `^GFA,576,576,9,\n${HEART_ROWS}^FS`),
        point: ['data', 'colon'],
      },
      { say: 'A row has 9 bytes, and 64 rows make 576 bytes.', point: ['b', 'd'] },
      { say: 'Move it like any other field.', send: label('^FO300,150', `^GFA,576,576,9,\n${HEART_ROWS}^FS`) },
      { say: '`^GF` cannot make it larger. For that, store it and use `^XG`.' },
    ],
  },
  {
    id: 'symbol',
    command: '^GS',
    name: 'Graphic symbol',
    format: '^GSo,h,w',
    summary: 'Prints a sign such as ® or ©. A letter in `^FD` says which one.',
    when: 'Use it for signs that a font does not have.',
    parts: {
      size: { name: 'o, h, w', text: 'Orientation, height and width, as in `^A`.' },
      a: { name: 'A, B, C', text: '® registered, © copyright, ™ trademark.' },
      d: { name: 'D, E', text: 'The approval marks of UL and CSA.' },
    },
    steps: [
      {
        say: 'The letter A is the sign for registered.',
        send: label('^FO50,50', '^GSN,150,150', '^FDA^FS'),
        point: ['a'],
      },
      { say: 'B is copyright.', send: label('^FO50,50', '^GSN,150,150', '^FDB^FS'), point: ['a'] },
      {
        say: 'Put it behind a name, and make it small.',
        send: label('^FO50,50^A0N,120^FDZebra^FS', '^FO350,50', '^GSN,50,50', '^FDA^FS'),
        point: ['size'],
      },
    ],
  },
];

export const storedGraphics = [
  {
    id: 'store-graphic',
    command: '~DG',
    name: 'Download graphic',
    format: '~DGd:f.x,t,w,data',
    summary: 'Stores an image in the printer, for `^XG` to print.',
    when: 'Send a logo once, and use it on many labels.',
    zpl: withHeart('^FO50,50', '^XGR:HEART.GRF,1,1^FS'),
    parts: {
      file: { name: 'd:f.x', text: 'Drive, name and type. `R:` is the RAM.' },
      t: { name: 't', text: 'Bytes of the whole image.' },
      w: { name: 'w', text: 'Bytes in a row. 9 bytes are 72 dots.' },
      data: { name: 'data', text: 'Hexadecimal, as in `^GF`. A colon repeats the row before it.' },
    },
    steps: [
      {
        say: '`~DG` stores a heart as HEART.GRF. Nothing is printed yet.',
        send: HEART_GRAPHIC,
        labels: 0,
        point: ['file', 'data'],
      },
      { say: 'A label prints it by its name.', send: heart(1), point: ['file'] },
      {
        say: 'Stored once, it can be printed as often as you like.',
        send: label('^FO50,50', '^XGR:HEART.GRF,1,1^FS', '^FO200,50', '^XGR:HEART.GRF,1,1^FS'),
        point: ['file'],
      },
    ],
  },
  {
    id: 'store-object',
    command: '~DY',
    name: 'Download object',
    format: '~DYd:f,b,x,t,w,data',
    summary: 'Stores an image or a font in the printer, in one of several formats.',
    when: 'Newer than `~DG`. It can store other kinds of files too.',
    zpl: `${SMALL_HEART}\n${heart(5)}`,
    parts: {
      file: { name: 'd:f', text: 'Drive and name, without the type.' },
      b: { name: 'b', text: 'How the data is written: `A` is hexadecimal text.' },
      x: { name: 'x', text: 'What it is: `G` is an image as in `~DG`.' },
      t: { name: 't, w', text: 'Bytes of the whole image, and bytes in a row.' },
    },
    steps: [
      {
        say: '`~DY` stores a heart of 8 x 8 dots. Each byte is one row.',
        send: SMALL_HEART,
        labels: 0,
        point: ['b', 'x', 't'],
      },
      { say: 'The name has no type here, but `^XG` needs it: .GRF.', send: heart(5), point: ['file'] },
      { say: 'Print it 10 times as large. That is the most.', send: heart(10), point: ['file'] },
      { say: 'The emulator does not read colons here. Send all rows, or use `~DG`.', point: ['b'] },
    ],
  },
  {
    id: 'recall-graphic',
    command: '^XG',
    name: 'Recall graphic',
    format: '^XGd:f.x,mx,my',
    summary: 'Prints a stored image, up to 10 times as large.',
    when: 'Use it for a logo that was stored with `~DG` or `~DY`.',
    parts: {
      file: { name: 'd:f.x', text: 'Drive, name and type of the image.' },
      mx: { name: 'mx', text: 'How many times as wide, from 1 to 10.' },
      my: { name: 'my', text: 'How many times as high, from 1 to 10.' },
    },
    steps: [
      {
        say: 'Store a heart, and print it in its own size.',
        send: withHeart('^FO50,50', '^XGR:HEART.GRF,1,1^FS'),
        point: ['file'],
      },
      { say: 'It is stored now. Print it four times as large.', send: heart(4), point: ['mx', 'my'] },
      { say: 'Twice as wide as high.', send: label('^FO50,50', '^XGR:HEART.GRF,8,4^FS'), point: ['mx'] },
    ],
  },
  {
    id: 'move-image',
    command: '^IM',
    name: 'Image move',
    format: '^IMd:f.x',
    summary: 'Prints a stored image in its own size.',
    when: 'A little faster than `^XG` on a real printer, but the size is fixed.',
    parts: { file: { name: 'd:f.x', text: 'Drive, name and type of the image.' } },
    steps: [
      {
        say: 'Store a heart, and print it. There is no size to set.',
        send: withHeart('^FO50,50', '^IMR:HEART.GRF^FS'),
        point: ['file'],
      },
      { say: '`^FO` sets the position.', send: label('^FO400,200', '^IMR:HEART.GRF^FS') },
      {
        say: 'Add a text beside it.',
        send: label('^FO400,200', '^IMR:HEART.GRF^FS', '^FO50,200^A0N,70^FDMade with^FS'),
      },
    ],
  },
  {
    id: 'load-image',
    command: '^IL',
    name: 'Image load',
    format: '^ILd:f.x',
    summary: 'Loads a stored image as the background of a label.',
    when: 'Use it for a form that is always the same, and print only the changing fields over it.',
    parts: {
      file: { name: 'd:f.x', text: 'Drive, name and type of the image.' },
      place: { name: 'Position', text: 'Always the upper left corner of the label. It has no `^FO`.' },
    },
    steps: [
      {
        say: 'Store a heart. It comes out in the upper left corner.',
        send: withHeart('^ILR:HEART.GRF^FS'),
        point: ['file', 'place'],
      },
      {
        say: 'Print a text over the background.',
        send: label('^ILR:HEART.GRF^FS', '^FO100,10^A0N,60^FDWith love^FS'),
      },
      {
        say: 'Change only the text for the next label.',
        send: label('^ILR:HEART.GRF^FS', '^FO100,10^A0N,60^FDGet well soon^FS'),
      },
    ],
  },
  {
    id: 'save-image',
    command: '^IS',
    name: 'Image save',
    format: '^ISd:f.x,p',
    summary: 'Stores the label as an image, for `^IL` to load.',
    when: 'Draw a form with many fields once, and print only the changing fields over it.',
    parts: {
      file: { name: 'd:f.x', text: 'Drive, name and type of the image: GRF or PNG.' },
      p: { name: 'p', text: '`Y` also prints the label, `N` only stores it.' },
    },
    steps: [
      {
        say: 'Store a form. With `N`, it is not printed.',
        send: FORM,
        labels: 0,
        point: ['file', 'p'],
      },
      {
        say: '`^IL` loads it, and the label adds its own text.',
        send: label('^ILR:FORM.GRF^FS', '^FO60,130^A0N,70^FDMilan^FS'),
        point: ['file'],
      },
      {
        say: 'Change only the text for the next label.',
        send: label('^ILR:FORM.GRF^FS', '^FO60,130^A0N,70^FDOslo^FS'),
      },
    ],
  },
];
