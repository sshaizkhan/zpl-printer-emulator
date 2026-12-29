/**
 * Draws barcodes like a printer where Labelize does not: the text below or above some of them, the digits below small
 * EAN-13, EAN-8 and UPC-A, the check digit of some UPC-E, the distances between the bars of POSTNET, PLANET and Plessey,
 * and the text of Code 128 in another font or with characters that are not ASCII.
 */
const { modeOf } = require('./code128');
const { fields } = require('./fields');
const { columnsOf, combine, readInk, readRows, trim } = require('./raster');
const { checkDigit } = require('./retail-digits');
const { barsOf, checkDigitOf, codeOf, withDigits } = require('./upc-e');

const MARGIN = 160; // dots, room for what is above and beside the bars
const TEXT_ROOM = 80; // dots, more than the text of a barcode is high
const DIGITS = '0123456789';

// The parameters of the barcodes that are drawn here: whether they have a text, and whether it is above the bars
const TEXT_PARAMETERS = {
  1: [3, 4], // Code 11
  5: [2, 3], // PLANET
  8: [2, 3], // EAN-8
  9: [2, 3], // UPC-E
  A: [2, 3], // Code 93
  C: [2, 3], // Code 128
  E: [2, 3], // EAN-13
  K: [3, 4], // Codabar
  P: [3, 4], // Plessey
  S: [2, 3], // UPC/EAN extension
  U: [2, 3], // UPC-A
  Z: [2, 3], // postal
};
const HAS_TEXT = { 1: 'Y', 8: 'Y', 9: 'Y', A: 'Y', C: 'Y', E: 'Y', K: 'Y', P: 'Y', S: 'Y', U: 'Y' }; // without the parameter
const IS_ABOVE = { S: 'Y' };

// Where each digit below a barcode starts, in modules from the first bar, and all of them in groups of equal distance:
// [first, last, count]
const DIGIT_PLACES = {
  8: [
    [5, 24, 4],
    [37, 56, 4],
  ],
  E: [
    [-11, -11, 1],
    [5, 38, 6],
    [51, 84, 6],
  ],
  U: [
    [-11, -11, 1],
    [12, 38, 5],
    [51, 77, 5],
    [97, 97, 1],
  ],
};

const isYes = (value) => /^Y/.test(value);

/** The sum of all values, each multiplied by its place from the right: 1, 2, 3 ... highest, 1, 2 ... */
const weigh = (values, highest, modulo) =>
  values.reduceRight((sum, value, i) => sum + value * (((values.length - 1 - i) % highest) + 1), 0) % modulo;

function withCheckDigits(text, characters, ...highest) {
  const values = [...text].map((character) => characters.indexOf(character));
  if (values.includes(-1)) return text;
  for (const weight of highest) values.push(weigh(values, weight, characters.length));
  return values.map((value) => characters[value]).join('');
}

const CODE_93 = `${DIGITS}ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%&'()`;
const CODE_11 = `${DIGITS}-`;

// The text of a Code 128 without characters of subset A, with the digits that a printer adds
function textOfCode128(values, data) {
  const mode = modeOf(values.join());
  const text = data.replace(/[\0-\x1f]/g, '');
  if (mode === 'U') {
    const digits = text.replace(/\D/g, '').slice(0, 19).padEnd(19, '0');
    return digits + checkDigit(digits);
  }
  if (mode === 'D') {
    // The check digit of an SSCC (00) or a GTIN (01) at the start
    return data
      .replace(/^([( ]*0[) ]*(?:0(?:[) ]*\d){17}|1(?:[) ]*\d){13})[) ]*)\d/, (_, before) => {
        return before + checkDigit(before.replace(/\D/g, '').slice(2));
      })
      .replace(/[\0-\x1f]/g, '');
  }
  return isYes(values[4]) && /^\d+$/.test(text) ? text + checkDigit(text) : text;
}

/** The text of a barcode: { text, mark }. mark is the sign at the start and at the end of it. */
function textOf(type, values, data) {
  if (type === 'A') return { text: isYes(values[4]) ? withCheckDigits(data, CODE_93, 20, 15) : data, mark: 'box' };
  if (type === '1')
    return { text: withCheckDigits(data, CODE_11, ...(isYes(values[1]) ? [10] : [10, 9])), mark: 'triangle' };
  if (type === 'K') {
    const [start, stop] = [values[5], values[6]].map((letter) => (/^[A-D]$/.test(letter) ? letter : 'A'));
    return { text: start + data + stop };
  }
  return { text: data };
}

/** The sign for the start or the end of a barcode, below a text with letters of this height */
function drawMark(mark, letterHeight) {
  const border = Math.max(Math.floor(letterHeight / 10), 1);
  const isBox = mark === 'box';
  const height = Math.round(letterHeight * (isBox ? 0.75 : 0.5));
  const width = Math.round(letterHeight * (isBox ? 0.4 : 0.5));
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      if (y >= height - border || (isBox && y < border)) return true;
      const toEdge = Math.min(x, width - 1 - x);
      if (isBox) return toEdge < border;
      const slope = Math.round(((height - 1 - y) * (width - 1)) / 2 / (height - 1));
      return toEdge >= slope && toEdge < slope + border;
    })
  );
}

/**
 * Moves the bars. place(bars) gets where they are, [{ start, width }], and returns where they should be, in the same
 * form.
 */
function moveBars(rows, place) {
  const bars = columnsOf(rows);
  const places = place(bars);
  const { start, width } = places.at(-1);
  return rows.map((row) => {
    const moved = Array(start + width).fill(false);
    places.forEach((bar, i) => moved.fill(row[bars[i].start], bar.start, bar.start + bar.width));
    return moved;
  });
}

const narrowest = (bars) => Math.min(...bars.map(({ width }) => width));

/** The bars of Plessey are drawn as if the ratio of ^BY was 3, and its fifth last bar is one module too narrow. */
function placePlessey(bars, ratio) {
  const module = narrowest(bars);
  const wide = Math.floor(module * ratio);
  const size = (dots) => (dots > 2 * module ? wide : module);
  let start = 0;
  return bars.map((bar, i) => {
    const width = size(bar.width) + (i === bars.length - 5 ? module : 0);
    const place = { start, width };
    const next = bars[i + 1];
    if (next) start += width + size(next.start - bar.start - bar.width);
    return place;
  });
}

/** The number below an Intelligent Mail barcode in its groups, as in 01 234 567094 987654321 01234 */
function formatIntelligentMail(data) {
  const digits = data.replace(/\D/g, '');
  const mailer = digits[5] === '9' ? 9 : 6;
  let start = 0;
  return [2, 3, mailer, 15 - mailer, 5, 4, 2]
    .map((length) => digits.slice(start, (start += length)))
    .filter(Boolean)
    .join(' ');
}

/**
 * Returns a barcode of a type that Labelize draws in another way, or null for all others:
 * { length, thickness, picture }. length and thickness are the size of its bars in dots, which the position is about,
 * and picture is { rows, left, top } from the top left corner of the bars, all when it is not turned.
 *
 * - field is its ZPL, and values are the parameters of the barcode
 * - ratio is that of the wide to the narrow bars in ^BY
 * - unit is the ^MU that counts for field
 * - draw(zpl, height) returns the image of a field in dots on paper of this height
 */
function drawBarcode({ type, values, field, ratio, unit, draw }) {
  const places = TEXT_PARAMETERS[type];
  if (!places) return null;
  const hasText = isYes(values[places[0]] ?? HAS_TEXT[type]);
  const isAbove = isYes(values[places[1]] ?? IS_ABOVE[type]);
  const isMail = type === 'Z' && values[4] === '3';
  const isPostal = type === 'Z' || type === '5';
  const lacksDigit = type === 'U' && values[4] === 'N'; // the check digit, in the text
  if (type === '9') return drawUpcE();
  const isEan = type === 'E' || type === '8' || type === 'U';
  if (!hasText && !isPostal && type !== 'P') return null;
  if (isEan && isAbove) return null;

  // Upright, and with the text or without it
  function drawWith(shows, position = '0,0', before = '', above = values[places[1]], zpl = field) {
    const upright = Array.from({ length: Math.max(values.length, places[0] + 1) }, (_, i) => values[i] ?? '');
    upright[0] = 'N';
    upright[places[0]] = shows;
    if (above) upright[places[1]] = above;
    if (lacksDigit) upright[4] = 'Y'; // it is left out after that
    const code = zpl.replace(/\^B([^Y])[^^~]*/i, `${before && `^MUD,1,1${before}${unit}`}^B$1${upright}`);
    return draw(`^FO${position}${unit}${code}`);
  }
  const [found] = fields(`^XA${field}^XZ`);
  const font = [...field.matchAll(/\^A[A-Z\d@][^^~]*/gi)].at(-1)?.[0];
  if (type === 'C' && (/>[479]/.test(field) || !(font || /[^\0-\x7f]/.test(found?.data)))) return null;
  const image = drawWith('N');
  let bars = readInk(image)?.rows;
  if (!bars) return null;
  const module = narrowest(columnsOf(bars));

  // Labelize draws the digits of larger ones like a printer
  if (isEan && module > 2) return lacksDigit ? drawWithoutLast() : null;
  if (isEan) return drawEan();
  if (type === 'P') bars = moveBars(bars, (found) => placePlessey(found, ratio));
  if (isPostal && module % 2) {
    // From a small one, because this one can be wider than the paper
    bars = moveBars(readInk(drawWith('N', '0,0', '^BY2')).rows, (found) =>
      found.map((_, i) => ({ start: i * Math.floor(module * 2.5), width: module }))
    );
  } else if (isPostal && !hasText) return null;
  const [length, thickness] = [bars[0].length, bars.length];

  const pictures = [{ rows: bars, left: 0, top: 0 }];
  const text = hasText && found?.data;
  if (text) {
    if (type === 'C') pictures.push(drawWithFont(textOfCode128(values, text)));
    else if (isMail) pictures.push(drawMailText(formatIntelligentMail(text)));
    else if (type === 'S' && isAbove) pictures.push(...drawExtensionText(text));
    else pictures.push(...drawText(textOf(type, values, text)));
  }
  return { length, thickness, picture: combine(pictures.filter(Boolean)) };

  // The text below a Code 128 has the same letters and the same distance to the bars
  function drawText({ text, mark }) {
    // Zeros beside the places of the marks tell where these are
    const shown = mark ? `0 ${text} 0` : text;
    const data = toCodes(shown.replaceAll('>', '>0'));
    const height = 10;
    const code = `^FO0,${isAbove ? TEXT_ROOM : 0}^BY${module}^BCN,${height},Y,${isAbove ? 'Y' : 'N'},N^FH_^FD${data}`;
    const drawn = draw(code, TEXT_ROOM + height);
    const from = isAbove ? TEXT_ROOM : 0;
    const width = columnsOf(readRows(drawn, 0, from, drawn.width, from + height)).at(-1);
    const written = isAbove ? readInk(drawn, 0, 0, drawn.width, from) : readInk(drawn, 0, height);
    if (!written || !width) return [];
    const left = written.left + Math.round((length - width.start - width.width) / 2);
    const top = isAbove ? written.top - TEXT_ROOM : thickness + written.top;
    if (!mark) return [{ rows: written.rows, left, top }];

    const columns = columnsOf(written.rows);
    const ends = [columns[0], columns.at(-1)];
    const [first, last] = ends.map((line) => line.start + line.width / 2);
    const pitch = (last - first) / (text.length + 3);
    const ink = trim(written.rows.map((row) => row.slice(columns[0].width, ends[1].start)));
    if (!ink) return [];
    const sign = drawMark(mark, ink.rows.length);
    return [
      { rows: ink.rows, left: left + columns[0].width + ink.left, top: top + ink.top },
      ...[first + pitch, last - pitch].map((middle) => ({
        rows: sign,
        left: left + Math.round(middle - sign[0].length / 2),
        top: top + ink.top + ink.rows.length - sign.length,
      })),
    ];
  }

  // In the font of ^A, which starts at the first bar, or in the usual one, which is in the middle
  function drawWithFont(text) {
    const upright = font?.replace(/^(\^A.)\s*[A-Z]?/i, '$1N') ?? `^MUD,1,1^AAN,${9 * module},${5 * module}`;
    const write = (block, data) =>
      readInk(draw(`^FO${TEXT_ROOM},${TEXT_ROOM}${unit}${upright}^CI28${block}^FH^FD${data}`));
    const written = write('', toCodes(text));
    if (!written) return null;
    const left = font ? written.left - TEXT_ROOM : Math.round((length - written.rows[0].length) / 2);
    let top = thickness + 6;
    if (isAbove) {
      const [one, two] = ['0', '0\\&0'].map((lines) => write('^FB999,2', lines)?.rows.length);
      top = one - two - 8; // the height of the font
    }
    return { rows: written.rows, left, top: top + written.top - TEXT_ROOM };
  }

  // In a small font, which starts at the first bar
  function drawMailText(text) {
    const high = 11;
    const written = readInk(draw(`^FO0,20^A0N,${high},${Math.max(Math.round(8.2 * module), 10)}^FD${text}`, 60));
    return written && { rows: written.rows, left: 1, top: isAbove ? -10 - written.rows.length : thickness + 5 };
  }

  // Closer to the bars than other texts
  function drawExtensionText(text) {
    if (module > 2) return [drawExtensionDigits(text)];
    return drawText({ text }).map((picture) => ({ ...picture, top: picture.top + 8 }));
  }

  // They have the font of EAN-13, closer together
  function drawExtensionDigits(text) {
    const drawDigits = (digits) => {
      const code = `^FO${MARGIN},0^BY${module}^BEN,10,Y,N^FD0${digits}00000`;
      const drawn = draw(code, TEXT_ROOM + 10);
      // Between the long bars at the start and in the middle
      return readInk(drawn, MARGIN + 3 * module + 1, 11, MARGIN + 46 * module - 1) ?? { rows: [[false]], left: 0 };
    };
    const slots = drawDigits('888888');
    const cells = columnsOf(slots.rows);
    const digits = drawDigits(text.padEnd(6, '0').slice(0, 6));
    if (cells.length !== 6) return null;
    const { width } = cells[0];
    const step = { 13: 19.8, 28: 40 }[width] ?? width * 1.45;
    const start = length / 2 - (text.length * step) / 2 + 1;
    const bottom = width > 13 ? -5 : -3;
    const shift = slots.left - digits.left;
    return combine(
      [...text].map((_, i) => ({
        // One dot more on each side, because an 8 is not the widest digit
        rows: digits.rows.map((row) =>
          Array.from({ length: width + 2 }, (_, x) => row[cells[i].start - 1 + x + shift] ?? false)
        ),
        left: Math.round(start + i * step) - 1,
        top: bottom - digits.rows.length,
      }))
    );
  }

  // Where the long bars of EAN-13, EAN-8 and UPC-A go on, at the edges and in the middle
  function findShort() {
    return bars.findIndex((row) => row.some((isBlack, x) => isBlack !== bars[0][x]));
  }

  // Labelize always draws the check digit of UPC-A, which is right of the bars
  function drawWithoutLast() {
    const { rows, left, top } = readInk(drawWith('Y', `${MARGIN},0`), 0, 0, MARGIN + bars[0].length);
    const picture = { rows, left: left - MARGIN, top };
    return { length: bars[0].length, thickness: findShort(), picture };
  }

  function drawEan() {
    const short = findShort();
    if (short < 0) return null;
    const pictures = [{ rows: bars, left: 0, top: 0 }, ...drawSmallDigits(short)];
    return { length: bars[0].length, thickness: short, picture: combine(pictures) };
  }

  // Labelize gives numbers that end with 4 the check digit of another number, which is also in the bars
  function drawUpcE() {
    const code = codeOf(field);
    if (!code?.endsWith('4')) return null;
    const drawCode = (number, shows, position) =>
      drawWith(shows, position, '', values[places[1]], withDigits(field, number));
    const bars = readInk(drawCode(code, 'N', '0,0'))?.rows;
    if (!bars) return null;

    const module = narrowest(columnsOf(bars));
    const pattern = barsOf(code);
    const [start, end] = [3 * module, (3 + pattern.length) * module];
    const long = bars.findIndex((row) => !row.slice(start, end).includes(true));
    const thickness = long < 0 ? bars.length : long;
    const isBar = (x, y) => y >= 0 && y < thickness && x >= start && x < end;
    const right = bars.map((row, y) =>
      row.map((isBlack, x) => (isBar(x, y) ? pattern[Math.floor((x - start) / module)] === '1' : isBlack))
    );
    const pictures = [{ rows: right, left: 0, top: 0 }];
    if (hasText) {
      // The check digit is taken from a number that has the same
      const numbers = Array.from({ length: 1000 }, (_, i) => `0${String(i).padStart(5, '0')}5`);
      const sample = numbers.find((number) => checkDigitOf(number) === checkDigitOf(code));
      const room = 14 * module; // for the digit at the left side
      const textOf = (number, left) => {
        const drawn = readRows(drawCode(number, 'Y', `${left},${MARGIN}`));
        return drawn.map((row, y) => row.map((isBlack, x) => isBlack && !isBar(x - left, y - MARGIN)));
      };
      const [shifted, own, other] = [textOf(code, room), textOf(code, 0), textOf(sample, 0)];
      const lastDigit = (rows) => columnsOf(rows.slice(0, MARGIN)).at(-1)?.start ?? 0;
      const edge = isAbove ? Math.min(lastDigit(own), lastDigit(other)) : bars[0].length;
      const text = trim(
        own.map((row, y) => [
          ...shifted[y].slice(0, room),
          ...row.map((isBlack, x) => (x < edge || (isAbove && y >= MARGIN) ? isBlack : other[y][x])),
        ])
      );
      pictures.push({ rows: text.rows, left: text.left - room, top: text.top - MARGIN });
    }
    return { length: bars[0].length, thickness, picture: combine(pictures) };
  }

  // The digits above the bars have the right shape, but Labelize squeezes those below. So these are taken from above.
  function drawSmallDigits(thickness) {
    const drawn = drawWith('Y', `${MARGIN},${MARGIN}`, '', 'Y');
    const lefts = DIGIT_PLACES[type].flatMap(([first, last, count]) =>
      Array.from({ length: count }, (_, i) =>
        Math.round(module * (first + (i * (last - first)) / Math.max(count - 1, 1)))
      )
    );
    const width = 6 * module;
    const inset = module - 1; // dots from the start of a cell to its digit
    const start = MARGIN + Math.floor((bars[0].length - lefts.length * width) / 2) - 2 * inset;
    const shown = lacksDigit ? lefts.slice(0, -1) : lefts;
    return shown.flatMap((left, i) => {
      const cell = start + i * width;
      const digit = readInk(drawn, cell, 0, cell + width, MARGIN);
      if (!digit) return [];
      const top = digit.top - MARGIN + thickness + (module === 1 ? 21 : 30);
      return [{ rows: digit.rows, left: left - inset + digit.left, top }];
    });
  }
}

// For ^FH
const toCodes = (text) =>
  text.replace(/[^A-Za-z\d |.-]+/g, (letters) => `_${Buffer.from(letters).toString('hex').match(/../g).join('_')}`);

module.exports = { drawBarcode };
