/**
 * The commands of ZPL II and what their parameters accept, from Zebra's programming guide:
 * https://docs.zebra.com/us/en/printers/software/zpl-pg.html
 */

const LABELS = require('./command-names.json');

// A parameter is { name, expected, accepts(value) }. Letters can be small or capital.
const oneOf = (name, values, expected = values.join(', ').replace(/, (?=[^,]*$)/, ' or ')) => ({
  name,
  expected,
  accepts: (value) => values.includes(value.toUpperCase()),
});
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const number = (name, min, max) => ({
  name,
  expected: `a number from ${min} to ${max}`,
  accepts: (value) => NUMBER.test(value) && Number(value) >= min && Number(value) <= max,
});
// With ^MU, these can be millimeters or inches, so that the limits do not apply
const dots = (name, min = 1, max = 32000) => ({ ...number(name, min, max), isLength: true });
const anything = (name) => ({ name, expected: 'any text', accepts: () => true });

const ORIENTATION = oneOf('orientation', ['N', 'R', 'I', 'B']);
const HEIGHT = dots('height');
const yesNo = (name) => oneOf(name, ['Y', 'N']);
const TEXT = yesNo('setting for the text line');
const TEXT_ABOVE = yesNo('setting for the text above');
const CHECK_DIGIT = yesNo('setting for the check digit');
const COLOR = oneOf('color', ['B', 'W']);
const JUSTIFICATION = oneOf('justification', ['0', '1', '2']);
const DPI = oneOf('dpi', ['150', '200', '300', '600']);
const START_STOP = ['A', 'B', 'C', 'D', '*', 'N', 'E', 'T'];
const PLAIN_BARCODE = [ORIENTATION, HEIGHT, TEXT, TEXT_ABOVE];
const AZTEC = [
  ORIENTATION,
  number('magnification', 1, 10),
  yesNo('setting for ECI codes'),
  {
    name: 'error correction',
    expected: '0 to 99, 101 to 104, 201 to 232 or 300',
    accepts: (value) => /^(?:\d{1,2}|10[1-4]|2(?:0[1-9]|[12]\d|3[0-2])|300)$/.test(value),
  },
  yesNo('setting for a menu symbol'),
  number('number of symbols', 1, 26),
  anything('ID of the symbols'),
];

/** The parameters of the commands that draw or place something. */
const PARAMETERS = {
  A: [ORIENTATION, dots('height', 0), dots('width', 0)], // the font is checked by itself
  'A@': [ORIENTATION, dots('height', 0), dots('width', 0), anything('file of the font')],
  B0: AZTEC,
  B1: [ORIENTATION, CHECK_DIGIT, HEIGHT, TEXT, TEXT_ABOVE],
  B2: [...PLAIN_BARCODE, CHECK_DIGIT],
  B3: [ORIENTATION, CHECK_DIGIT, HEIGHT, TEXT, TEXT_ABOVE],
  B4: [ORIENTATION, HEIGHT, oneOf('text line', ['N', 'A', 'B']), oneOf('mode', [...'012345A'])],
  B5: PLAIN_BARCODE,
  B7: [
    ORIENTATION,
    HEIGHT,
    number('security level', 0, 8),
    number('number of columns', 1, 30),
    number('number of rows', 3, 90),
    yesNo('setting to shorten the barcode'),
  ],
  B8: PLAIN_BARCODE,
  B9: [...PLAIN_BARCODE, CHECK_DIGIT],
  BA: [...PLAIN_BARCODE, CHECK_DIGIT],
  BB: [
    ORIENTATION,
    dots('height', 2),
    yesNo('security level'),
    number('number of columns', 2, 62),
    number('number of rows', 1, 22),
    oneOf('mode', ['A', 'E', 'F']),
  ],
  BC: [...PLAIN_BARCODE, CHECK_DIGIT, oneOf('mode', ['N', 'U', 'A', 'D'])],
  BD: [number('mode', 2, 6), number('symbol number', 1, 8), number('number of symbols', 1, 8)],
  BE: PLAIN_BARCODE,
  BF: [ORIENTATION, HEIGHT, number('mode', 0, 33)],
  BI: PLAIN_BARCODE,
  BJ: PLAIN_BARCODE,
  BK: [
    ORIENTATION,
    CHECK_DIGIT,
    HEIGHT,
    TEXT,
    TEXT_ABOVE,
    oneOf('start character', START_STOP),
    oneOf('stop character', START_STOP),
  ],
  BL: [ORIENTATION, HEIGHT, TEXT_ABOVE],
  BM: [
    ORIENTATION,
    oneOf('check digit', ['A', 'B', 'C', 'D']),
    HEIGHT,
    TEXT,
    TEXT_ABOVE,
    yesNo('setting for the check digit in the text line'),
  ],
  BO: AZTEC,
  BP: [ORIENTATION, CHECK_DIGIT, HEIGHT, TEXT, TEXT_ABOVE],
  BQ: [
    { ...ORIENTATION, expected: 'N, because QR codes cannot be turned', accepts: (value) => /^N$/i.test(value) },
    oneOf('model', ['1', '2']),
    number('magnification', 1, 100),
    oneOf('error correction', ['H', 'Q', 'M', 'L']),
    number('mask', 0, 7),
  ],
  BR: [
    ORIENTATION,
    number('type', 1, 12),
    number('magnification', 1, 10),
    number('height of the separator', 1, 2),
    HEIGHT,
    number('number of segments', 2, 22),
  ],
  BS: PLAIN_BARCODE,
  BT: [
    ORIENTATION,
    number('width of the Code 39 bars', 1, 10),
    number('ratio', 2, 3),
    dots('height of the Code 39 barcode', 1, 9999),
    dots('height of the rows', 1, 255),
    number('width of the MicroPDF417 bars', 1, 10),
  ],
  BU: [...PLAIN_BARCODE, CHECK_DIGIT],
  BX: [
    ORIENTATION,
    dots('size of the elements', 0),
    oneOf('quality', ['0', '50', '80', '100', '140', '200']),
    number('number of columns', 0, 144),
    number('number of rows', 0, 144),
    number('format', 0, 6),
    anything('escape character'),
    oneOf('shape', ['1', '2']),
  ],
  BY: [dots('width of the bars', 1, 10), number('ratio', 2, 3), HEIGHT],
  BZ: [...PLAIN_BARCODE, oneOf('type', ['0', '1', '2', '3'])],
  CF: [
    { name: 'font', expected: 'one letter or digit', accepts: (value) => /^[A-Z0-9]$/i.test(value) },
    dots('height', 0),
    dots('width', 0),
  ],
  FB: [
    dots('width', 0),
    number('number of lines', 1, 9999),
    dots('space between the lines', -9999, 9999),
    oneOf('justification', ['L', 'C', 'R', 'J']),
    dots('indent', 0, 9999),
  ],
  FO: [dots('x position', 0), dots('y position', 0), JUSTIFICATION],
  FP: [oneOf('direction', ['H', 'V', 'R']), dots('gap', 0, 9999)],
  FT: [dots('x position', 0), dots('y position', 0), JUSTIFICATION],
  FW: [ORIENTATION, JUSTIFICATION],
  // A smaller width or height than the thickness is common for lines
  GB: [dots('width', 0), dots('height', 0), dots('thickness'), COLOR, number('rounding', 0, 8)],
  GC: [dots('diameter', 3, 4095), dots('thickness', 1, 4095), COLOR],
  GD: [
    dots('width', 0),
    dots('height', 0),
    dots('thickness'),
    COLOR,
    oneOf('direction', ['R', 'L', '/', '\\'], 'R or L'),
  ],
  GE: [dots('width', 3, 4095), dots('height', 3, 4095), dots('thickness', 1, 4095), COLOR],
  GS: [ORIENTATION, dots('height', 0), dots('width', 0)],
  IS: [anything('file'), yesNo('setting to print the label')],
  LH: [dots('x position', 0), dots('y position', 0)],
  LL: [dots('length'), yesNo('setting for all kinds of paper')],
  LR: [yesNo('setting')],
  LS: [dots('shift', -9999, 9999)],
  LT: [dots('shift', -240, 240)],
  MN: [oneOf('kind of paper', ['N', 'Y', 'W', 'M', 'A', 'V']), dots('offset of the mark', -240, 566)],
  MU: [oneOf('unit', ['D', 'I', 'M']), DPI, DPI], // the same number twice switches the conversion off,
  PM: [yesNo('setting')],
  PO: [oneOf('orientation', ['N', 'I'])],
  PQ: [
    number('number of labels', 1, 99999999),
    number('number of labels between pauses', 0, 99999999),
    number('number of copies of each serial number', 0, 99999999),
    yesNo('setting to skip the pauses'),
    yesNo('setting to cut after an error'),
  ],
  PW: [dots('width', 2)],
  SF: [
    {
      name: 'mask',
      expected: 'made of the letters D, H, O, A and N, and % for what stays',
      accepts: (value) => /^[DHOAN%]+$/i.test(value),
    },
    anything('increment'),
  ],
  SN: [anything('first value'), number('increment', -999999999999, 999999999999), yesNo('setting for leading zeros')],
  TB: [ORIENTATION, dots('width'), dots('height')],
  XG: [anything('file'), number('magnification', 1, 10), number('magnification', 1, 10)],
};

const names = (text) => text.trim().split(/\s+/);

/** Every command by its prefix, including those of RFID printers and older firmware. */
const COMMANDS = {
  '^': new Set(
    names(`
    A A@ B0 B1 B2 B3 B4 B5 B7 B8 B9 BA BB BC BD BE BF BI BJ BK BL BM BO BP BQ BR BS BT BU BX BY BZ
    CC CD CF CI CM CN CO CP CT CV CW DF EG FB FC FD FE FH FL FM FN FO FP FR FS FT FV FW FX GB GC GD GE GF GS
    HF HG HH HL HR HT HV HW HY HZ ID IL IM IS JB JH JI JJ JM JS JT JU JW JZ KC KD KL KN KP KV
    LF LH LL LR LS LT MA MC MD MF MI ML MM MN MP MT MU MW NB NC ND NI NN NP NS NT NW PA PF PH PM PN PO PP PQ PR PW
    RA RB RE RF RI RL RM RN RP RQ RR RS RT RU RW RZ SC SE SF SI SL SN SO SP SQ SR SS ST SX SZ
    TB TO WA WD WE WF WI WL WP WR WS WT WV WX XA XB XF XG XS XZ ZZ`)
  ),
  '~': new Set(
    names(`
    CC CD CT DB DE DG DN DS DT DU DY EG HB HD HI HL HM HQ HS HU JA JB JC JD JE JF JG JI JL JN JO JP JQ JR JS JX
    KB NC NR NT PH PL PM PP PR PS RO RV SD TA WC WD WL WQ WR`)
  ),
};

const isKnown = ({ name, code }) => !!code && COMMANDS[name[0]].has(code);

/**
 * What to tell people about the commands: [{ name, label, parameters: [{ name, expected }] }]. label is null for
 * those that are only known by their name, and parameters is empty where they are not checked.
 */
const describeCommands = () =>
  Object.entries(COMMANDS).flatMap(([prefix, codes]) =>
    [...codes].map((code) => {
      const parameters = ((prefix === '^' && PARAMETERS[code]) || []).map(({ name, expected }) => ({ name, expected }));
      if (code === 'A')
        parameters[0] = { name: 'font and orientation', expected: 'a letter or digit, then N, R, I or B' };
      return { name: prefix + code, label: LABELS[prefix + code] ?? null, parameters };
    })
  );

module.exports = { COMMANDS, describeCommands, isKnown, NUMBER, PARAMETERS };
