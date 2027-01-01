import { label } from './label.mjs';

export default [
  {
    id: 'field-origin',
    command: '^FO',
    name: 'Field origin',
    format: '^FOx,y',
    summary: 'Sets where a field starts: its upper left corner.',
    when: 'Nearly every field starts with it.',
    parts: {
      x: { name: 'x', text: 'Dots from the left edge. 8 dots are 1 mm on this printer.' },
      y: { name: 'y', text: 'Dots from the top edge.' },
    },
    steps: [
      {
        say: 'The text starts 50 dots from the left and 50 from the top.',
        send: label('^FO50,50', '^A0N,60^FDHere^FS'),
        point: ['x', 'y'],
      },
      { say: 'A larger x moves it to the right.', send: label('^FO400,50', '^A0N,60^FDHere^FS'), point: ['x'] },
      { say: 'A larger y moves it down.', send: label('^FO400,300', '^A0N,60^FDHere^FS'), point: ['y'] },
      {
        say: 'Boxes and barcodes start at their upper left corner too.',
        send: label('^FO400,300', '^A0N,60^FDHere^FS', '^FO50,50', '^GB250,150,4^FS'),
        point: ['x', 'y'],
      },
    ],
  },
  {
    id: 'field-typeset',
    command: '^FT',
    name: 'Field typeset',
    format: '^FTx,y',
    summary: 'Sets where a field starts: the line that the text stands on.',
    when: 'Use it to put texts of different sizes on one line.',
    parts: {
      x: { name: 'x', text: 'Dots from the left edge. Without `x` or `y`, the field goes on where the last one ends.' },
      y: { name: 'y', text: 'Dots from the top edge to the baseline, the line that the letters stand on.' },
      fo: { name: '^FO', text: 'Positions the top of the text instead.' },
    },
    steps: [
      {
        say: 'With `^FO`, two sizes line up at the top.',
        send: label('^FO50,200', '^A0N,120^FD25^FS', '^FO200,200', '^A0N,50^FDkg^FS'),
        point: ['fo'],
      },
      {
        say: 'With `^FT`, they stand on the same line.',
        send: label('^FT50,200', '^A0N,120^FD25^FS', '^FT200,200', '^A0N,50^FDkg^FS'),
        point: ['x', 'y'],
      },
      {
        say: 'This line is at 200 dots. The text stands on it.',
        send: label('^FT50,200', '^A0N,120^FD25^FS', '^FT200,200', '^A0N,50^FDkg^FS', '^FO0,200^GB812,2,2^FS'),
        point: ['y'],
      },
    ],
  },
  {
    id: 'field-data',
    command: '^FD',
    name: 'Field data',
    format: '^FDtext',
    summary: 'The text of a field, or the content of its barcode.',
    when: 'Every text and every barcode has one. `^FS` ends it.',
    parts: {
      text: { name: 'text', text: 'Everything up to the next `^` or `~`. For these two characters, use `^FH`.' },
      code: { name: 'Barcodes', text: 'After a barcode command, the text becomes a barcode.' },
      fs: { name: '^FS', text: 'Ends the field.' },
    },
    steps: [
      {
        say: 'The text after `^FD` is printed.',
        send: label('^FO50,60', '^A0N,70', '^FDORDER 1001^FS'),
        point: ['text'],
      },
      {
        say: 'Change it, and the label changes.',
        send: label('^FO50,60', '^A0N,70', '^FDORDER 1002^FS'),
        point: ['text'],
      },
      {
        say: 'After a barcode command, the same data becomes a barcode.',
        send: label('^FO50,60', '^BY3^BCN,150', '^FDORDER 1002^FS'),
        point: ['code'],
      },
    ],
  },
  {
    id: 'field-variable',
    command: '^FV',
    name: 'Field variable',
    format: '^FVtext',
    summary: 'Like `^FD`, for a text that is different on every label.',
    when: 'With `^MCN`, a printer keeps the other fields for the next label, so only `^FV` fields have to be sent again. The emulator does not keep them: send whole labels.',
    parts: {
      text: { name: 'text', text: 'The text or the content of a barcode, up to the next `^` or `~`.' },
      fd: { name: '^FD', text: 'For everything that stays the same.' },
    },
    steps: [
      {
        say: 'The heading is fixed. The number is variable.',
        send: label('^FO50,50^A0N,50^FDSerial number^FS', '^FO50,140^A0N,110', '^FV0001^FS'),
        point: ['fd', 'text'],
      },
      {
        say: 'The next label has another number.',
        send: label('^FO50,50^A0N,50^FDSerial number^FS', '^FO50,140^A0N,110', '^FV0002^FS'),
        point: ['text'],
      },
      {
        say: '`^FV` works for barcodes too.',
        send: label('^FO50,50^A0N,50^FDSerial number^FS', '^FO50,140^BY4^BCN,130', '^FV0002^FS'),
        point: ['text'],
      },
    ],
  },
  {
    id: 'field-separator',
    command: '^FS',
    name: 'Field separator',
    format: '^FS',
    summary: 'Ends a field.',
    when: 'Put it after every field. Font, block and barcode settings of the field end with it.',
    parts: {
      fs: { name: '^FS', text: 'Has no parameters.' },
      next: { name: 'After it', text: 'The next field starts again with the default font.' },
    },
    steps: [
      { say: 'One field: position, font, text, end.', send: label('^FO50,50^A0N,80^FDFirst^FS'), point: ['fs'] },
      {
        say: 'The next field starts after it.',
        send: label('^FO50,50^A0N,80^FDFirst^FS', '^FO50,180^A0N,80^FDSecond^FS'),
        point: ['fs'],
      },
      {
        say: '`^A` ended with the first field. Without its own `^A`, the second one is small.',
        send: label('^FO50,50^A0N,80^FDFirst^FS', '^FO50,180^FDSecond^FS'),
        point: ['next'],
      },
    ],
  },
  {
    id: 'field-hex',
    command: '^FH',
    name: 'Field hexadecimal',
    format: '^FHa',
    summary: 'Lets you write characters as hexadecimal codes in `^FD`.',
    when: 'Use it for `^` and `~`, which would start a command, and for control characters in barcodes.',
    parts: {
      a: { name: 'a', text: 'The character before each code. `_` if you leave it out.' },
      code: { name: '_5E', text: 'Two hexadecimal digits, such as `_5E` for ^ and `_7E` for ~.' },
      utf: { name: 'UTF-8', text: 'With `^CI28`, several codes can make one character: `_C3_BC` is ü.' },
    },
    steps: [
      {
        say: 'Without `^FH`, the codes are printed as they are.',
        send: label('^FO50,60^A0N,80', '^FD5 _5E 2^FS'),
        point: ['code'],
      },
      {
        say: 'With `^FH`, `_5E` becomes a caret.',
        send: label('^FO50,60^A0N,80', '^FH^FD5 _5E 2^FS'),
        point: ['a', 'code'],
      },
      {
        say: 'Another character can start the codes.',
        send: label('^FO50,60^A0N,80', '^FH#^FD5 #5E 2^FS'),
        point: ['a'],
      },
      {
        say: 'In UTF-8, two codes make this letter.',
        send: label('^CI28', '^FO50,60^A0N,80', '^FH^FDM_C3_BCnchen^FS'),
        point: ['utf'],
      },
    ],
  },
  {
    id: 'field-reverse',
    command: '^FR',
    name: 'Field reverse',
    format: '^FR',
    summary: 'Prints a field in the opposite colour of what is below it.',
    when: 'Use it for white text on a black bar.',
    parts: {
      black: { name: 'On black', text: 'The field prints white.' },
      white: { name: 'On white', text: 'The field prints black.' },
      one: { name: 'One field', text: 'It counts for its own field. For all fields, use `^LR`.' },
    },
    steps: [
      {
        say: 'Black text on a black bar cannot be seen.',
        send: label('^FO50,60^GB450,140,140^FS', '^FO90,95^A0N,90^FDFRAGILE^FS'),
      },
      {
        say: '`^FR` prints it white.',
        send: label('^FO50,60^GB450,140,140^FS', '^FO90,95^FR^A0N,90^FDFRAGILE^FS'),
        point: ['black'],
      },
      {
        say: 'Move it over the edge: white on black, and black on white.',
        send: label('^FO50,60^GB450,140,140^FS', '^FO290,95^FR^A0N,90^FDFRAGILE^FS'),
        point: ['black', 'white'],
      },
    ],
  },
  {
    id: 'field-orientation',
    command: '^FW',
    name: 'Field orientation',
    format: '^FWr',
    summary: 'Sets the orientation for all following fields that do not have their own.',
    when: 'Turns a whole label by 90 degrees without changing every font and barcode.',
    parts: {
      r: { name: 'r', text: '`N` normal, `R` turned 90°, `I` upside down, `B` 270°.' },
      own: { name: 'Own orientation', text: 'A field with one, such as `^A0N`, ignores `^FW`.' },
    },
    steps: [
      {
        say: '`N` is the normal orientation.',
        send: label('^FWN', '^FO100,50^A0,70^FDSide A^FS', '^FO400,50^A0,70^FDSide B^FS'),
        point: ['r'],
      },
      {
        say: '`R` turns both fields by 90 degrees.',
        send: label('^FWR', '^FO100,50^A0,70^FDSide A^FS', '^FO400,50^A0,70^FDSide B^FS'),
        point: ['r'],
      },
      {
        say: '`B` turns them the other way.',
        send: label('^FWB', '^FO100,50^A0,70^FDSide A^FS', '^FO400,50^A0,70^FDSide B^FS'),
        point: ['r'],
      },
      {
        say: 'A field with its own orientation ignores it.',
        send: label('^FWB', '^FO100,50^A0,70^FDSide A^FS', '^FO400,50^A0N,70^FDSide B^FS'),
        point: ['own'],
      },
    ],
  },
  {
    id: 'field-clock',
    command: '^FC',
    name: 'Field clock',
    format: '^FCa,b,c',
    summary: 'Prints the date and time of the printer in a field.',
    when: 'Use it for a production date, when the label itself is always the same.',
    parts: {
      a: { name: 'a', text: 'The character before each code. `%` is usual.' },
      date: { name: 'Date', text: '`%d` day, `%m` month, `%Y` year, `%y` its last two digits.' },
      time: {
        name: 'Time',
        text: '`%H` hour, `%M` minute, `%S` second. The emulator uses the time zone of its computer. In Docker, set it with `-e TZ=Europe/Berlin`.',
      },
    },
    steps: [
      { say: 'Without `^FC`, the codes are printed as text.', send: label('^FO50,60^A0N,80', '^FD%Y-%m-%d^FS') },
      {
        say: '`^FC%` replaces them by the date of today.',
        send: label('^FO50,60^A0N,80', '^FC%^FD%Y-%m-%d^FS'),
        point: ['a', 'date'],
      },
      {
        say: 'Choose the order and what is between them.',
        send: label('^FO50,60^A0N,80', '^FC%^FD%d/%m/%y^FS'),
        point: ['date'],
      },
      {
        say: 'Hours and minutes work the same way.',
        send: label('^FO50,60^A0N,80', '^FC%^FD%d/%m/%y %H:%M^FS'),
        point: ['time'],
      },
    ],
  },
  {
    id: 'serial-number',
    command: '^SN',
    name: 'Serialization data',
    format: '^SNv,n,z',
    summary: 'Prints a number that the printer counts up from copy to copy.',
    when: 'Use it with `^PQ` to print many numbered labels from one format.',
    parts: {
      v: { name: 'v', text: 'The first value. Letters before the number stay.' },
      n: { name: 'n', text: 'How much to add for each label. Negative counts down.' },
      z: { name: 'z', text: '`Y` prints leading zeros, `N` does not.' },
    },
    steps: [
      {
        say: '`^SN` takes the place of `^FD`. The count starts at 1.',
        send: label('^FO50,60^A0N,100', '^SN0001,1,Y^FS'),
        point: ['v', 'n'],
      },
      {
        say: 'Letters can stand before the number.',
        send: label('^FO50,60^A0N,100', '^SNBOX0001,1,Y^FS'),
        point: ['v'],
      },
      { say: 'It works in a barcode too.', send: label('^FO50,60^BY3^BCN,150', '^SNBOX0001,1,Y^FS'), point: ['v'] },
      {
        say: '`^PQ3` prints three labels. Each gets the next number.',
        send: label('^FO50,60^BY3^BCN,150', '^SNBOX0001,1,Y^FS', '^PQ3'),
        labels: 3,
        point: ['n'],
      },
    ],
  },
  {
    id: 'serial-mask',
    command: '^SF',
    name: 'Serialization field',
    format: '^SFa,b',
    summary: 'Counts up the text of `^FD` from copy to copy, also in letters.',
    when: 'Use it instead of `^SN` when letters count too, or when only some of the characters may change.',
    parts: {
      a: {
        name: 'a',
        text: 'One letter for each of the last characters. `D` counts from 0 to 9, `H` to F, `O` to 7, `A` from A to Z, `N` from 0 to Z. Small letters count through small letters. `%` stays.',
      },
      b: { name: 'b', text: 'How much to add, in the same characters. For `A`, B adds 1. Without it, 1 is added.' },
    },
    steps: [
      {
        say: 'The last four digits count, and `^PQ2` prints two labels. After 9999, the letters go on.',
        send: label('^FO50,60^A0N,100', '^FDBL9999^SFAAdddd,1^FS', '^PQ2'),
        labels: 2,
        point: ['a', 'b'],
      },
      {
        say: '`%` keeps the hyphen. Both numbers count.',
        send: label('^FO50,60^A0N,100', '^FDBL00-0^SFAAdd%d,1%1^FS', '^PQ2'),
        labels: 2,
        point: ['a'],
      },
      {
        say: 'F is the fifth letter after A, so it adds 5.',
        send: label('^FO50,60^A0N,100', '^FD12A^SFnnA,F^FS', '^PQ3'),
        labels: 3,
        point: ['b'],
      },
    ],
  },
  {
    id: 'prefixes',
    command: '^CC',
    name: 'Change the prefixes',
    format: '^CCx',
    summary:
      'Changes the character that starts commands. `^CT` changes the tilde, and `^CD` the comma between parameters.',
    when: 'Use it when `^`, `~` or the comma cannot be sent, or for much text that contains them. The change stays for all later labels, so change it back.',
    parts: {
      x: { name: 'x', text: 'The new character. It counts immediately, also for `XZ`.' },
      ct: { name: '^CT', text: 'Changes the `~` of commands such as `~HS`.' },
      cd: { name: '^CD', text: 'Changes the comma between parameters.' },
    },
    steps: [
      {
        say: 'After `^CC/`, commands start with a slash. `/CC^` changes it back.',
        send: label('^CC/', '/FO50,60/A0N,100/FDSlash/FS', '/CC^'),
        point: ['x'],
      },
      {
        say: 'Now `^` is a character like any other.',
        send: label('^CC/', '/FO50,60/A0N,100/FD5 ^ 2/FS', '/CC^'),
        point: ['x'],
      },
      {
        say: 'After `^CD;`, semicolons separate the parameters.',
        send: label('^CD;', '^FO50;60^A0N;100^FD1,000^FS', '^CD,'),
        point: ['cd'],
      },
    ],
  },
  {
    id: 'comment',
    command: '^FX',
    name: 'Comment',
    format: '^FXtext',
    summary: 'A note in the ZPL that is not printed.',
    when: 'Explain the parts of a long label to whoever has to change it.',
    parts: {
      text: { name: 'text', text: 'Everything up to the next `^` or `~`, so a comment cannot contain them.' },
    },
    steps: [
      {
        say: 'A label with two fields.',
        send: label('^FO50,50^A0N,60^FDAnna Smith^FS', '^FO50,130^A0N,60^FDNew York^FS'),
      },
      {
        say: 'Add a comment above each. The label stays the same.',
        send: label(
          '^FX The name',
          '^FO50,50^A0N,60^FDAnna Smith^FS',
          '^FX The city',
          '^FO50,130^A0N,60^FDNew York^FS'
        ),
        point: ['text'],
      },
      { say: 'A comment ends at the next caret. The command after it works again.', point: ['text'] },
    ],
  },
];
