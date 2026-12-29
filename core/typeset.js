/**
 * Places fields like a printer where Labelize does not: graphics, barcodes and images that would start outside the
 * label, and lines that are centred. Some barcodes become an image, because Labelize draws them in another way.
 */
const { drawBarcode } = require('./barcode-parts');
const { toGraphicField, turnRows } = require('./raster');
const { groupFields, tokenize } = require('./tokens');
const { DOTS, followUnit } = require('./units');

const SMALLEST = { GB: 1, GC: 3, GD: 3, GE: 3 }; // dots
const SETUP = '\\^(MU|LH|FW|BY|CF|CI|CW|FE|FL|PA)([^^~]*)';
const FIELD = '\\^(F[OT])([^^~]*)([^^]*(?:\\^(?!FS|FO|FT|XZ)[^^]*)*)'; // without the ^FS that ends it
const COMES_AFTER = /^(?:A@?|B[^Y]|F[BCHPR]|TB)$/; // commands that can be before ^FO, but here only after it
const GRAPHIC = /^\^(?:G[BCDEF]|XG|IM)$/;
const BARCODE = /\^B([^Y])([^^~]*)/i;
// The parameter of a barcode that prints its text
const TEXT_PARAMETER = {
  1: 3,
  2: 2,
  3: 3,
  4: 2,
  8: 2,
  9: 2,
  A: 2,
  C: 2,
  E: 2,
  I: 2,
  J: 2,
  K: 3,
  M: 3,
  P: 3,
  S: 2,
  U: 2,
  Z: 2,
};
const QR_STEP = 8; // modules. A printer leaves some free at the right side of ^BQ, up to a multiple of these.
const LONG_BARS = { 8: 13, 9: 13, E: 13, U: 13 }; // dots that the long bars of these barcodes go below the others
const DEFAULT_MODULE = [
  [24, 6],
  [12, 3],
]; // dots, from this many dots per mm. Otherwise 2.

const split = (parameters) => parameters.split(',').map((value) => value.trim().toUpperCase() || undefined);
const find = (field, code) => {
  const found = [...field.matchAll(new RegExp(`\\^${code}([^^~]*)`, 'gi'))].at(-1);
  return found && split(found[1]);
};

// The size of what is drawn, from the top left corner of the paper, and where it starts
function inkOf({ width, height, data }) {
  const ink = { width: 0, height: 0, left: width, top: height };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4] >= 128) continue;
      ink.width = Math.max(ink.width, x + 1);
      ink.height = y + 1;
      ink.left = Math.min(ink.left, x);
      ink.top = Math.min(ink.top, y);
    }
  }
  return ink;
}

// The width of an image in dots. files is the ZPL that stores the graphics which ^XG and ^IM recall.
function widthOfImage(kind, values, files) {
  if (kind === 'GF') return values[3] * 8;
  const nameOf = (file) => file.replace(/^.*:/, '').replace(/\..*$/, '').trim().toUpperCase();
  for (const [, name, bytesPerRow] of files.matchAll(/~DG([^,~^]*),[^,]*,\s*(\d+)/gi)) {
    if (nameOf(name) === nameOf(values[0] ?? '')) return bytesPerRow * 8 * (kind === 'XG' ? values[1] || 1 : 1);
  }
  return 0;
}

// ^FR counts for its whole field. Labelize only reverses the graphics after it.
function moveReversal(tokens) {
  const graphic = tokens.findIndex(({ name }) => GRAPHIC.test(name));
  const reversal = graphic < 0 ? -1 : tokens.findIndex(({ name }, i) => i > graphic && name === '^FR');
  if (reversal < 0) return tokens;
  const others = tokens.filter((_, i) => i !== reversal);
  return [...others.slice(0, graphic), tokens[reversal], ...others.slice(graphic)];
}

/** Moves ^FO and ^FT to the start of their fields, and ^FR before their graphics. */
function movePositions(zpl) {
  const isPosition = ({ name }) => name === '^FO' || name === '^FT';
  const others = (tokens) => tokens.filter((token) => !isPosition(token));
  const fields = groupFields(tokenize(zpl))
    .map(moveReversal)
    .map((tokens) => {
      const start = tokens.findIndex(({ code }) => COMES_AFTER.test(code));
      const position = tokens.findLast(isPosition);
      const between = start < 0 ? [] : tokens.slice(start, tokens.indexOf(position) + 1);
      // These change what the position means
      if (!between.length || between.some(({ code }) => /^(?:MU|LH|FW)$/.test(code))) return tokens;
      return [...others(tokens.slice(0, start)), position, ...others(tokens.slice(start))];
    });
  const texts = fields.flat().map(({ text }) => text);
  return texts.join('');
}

/**
 * Returns the ZPL of a label with such fields in the right place. dpmm is the number of dots per mm, and
 * draw(zpl, height) returns the image { width, height, data } of a label, which tells how large a field is. height is
 * that of the paper in dots, and can be left out.
 */
function placeFields(zpl, dpmm, draw) {
  const files = zpl.slice(0, Math.max(zpl.search(/\^XA/i), 0));
  const moduleSize = DEFAULT_MODULE.find(([density]) => dpmm >= density)?.[1] ?? 2;
  let unit = DOTS;
  let home = [0, 0];
  let turn = 'N'; // of ^FW
  let justification = '0'; // of ^FW
  let fontHeight = 9; // of ^CF, and at first of font A
  let ratio = 3; // of the bars, of ^BY
  let setup = ''; // commands that change the size of the fields after them
  let restore = ''; // the ^LH to go back to after a field
  const toDots = (value) => Math.round(parseFloat(value) * unit.dots) || 0;
  const inUnit = ([x, y]) => `${x / unit.dots},${y / unit.dots}`;
  const setUnit = ({ letter, conversion }) => `^MU${letter},1,${conversion}`;
  const drawField = (field, height) => draw(`${files}^XA${setup}^FWN^LH0,0${field}^FS^XZ`, height);

  function follow(name, parameters) {
    const values = split(parameters);
    if (name === 'MU') unit = followUnit(parameters, dpmm, unit);
    if (name === 'LH') home = [toDots(values[0]), toDots(values[1])];
    if (name === 'FW') [turn, justification] = [values[0] ?? turn, values[1] ?? justification];
    if (name === 'CF') fontHeight = toDots(values[1]) || fontHeight || toDots(values[2]);
    if (name === 'BY') ratio = parseFloat(values[1]) || ratio;
    if (name !== 'LH' && name !== 'FW') setup += `^${name}${parameters}`;
  }

  // Each of these returns { length, thickness, turn } in dots, along and across the direction of reading, or null if
  // Labelize places the field like a printer. picture replaces the field: it is { rows, left, top }, from the top left
  // corner of what length and thickness are about, all when it is not turned.
  function measureGraphic(kind, size) {
    const [width = 0, second = 0, border = 0] = size.map((value) => toDots(value));
    const smallest = Math.max(SMALLEST[kind], kind === 'GB' ? border : 0);
    const height = kind === 'GC' ? width : second;
    return { length: Math.max(width, smallest), thickness: Math.max(height, smallest), turn: 'N' };
  }

  const ratioOf = (field) => parseFloat(find(field, 'BY')?.[1]) || ratio;

  function measureBarcode(field, type, values, isRight) {
    const isTurned = type !== 'D' && type !== 'Q';
    const direction = isTurned ? (values[0] ?? (type === 'R' ? 'R' : turn)) : 'N';
    const barcode = drawBarcode({
      type,
      values,
      field,
      ratio: ratioOf(field),
      unit: setUnit(unit),
      draw: (zpl, height) => drawField(setUnit(DOTS) + zpl, height),
    });
    if (barcode) return { ...barcode, turn: direction };
    if (!isRight) return null;
    const upright = [...values];
    if (isTurned) upright[0] = 'N';
    if (TEXT_PARAMETER[type]) upright[TEXT_PARAMETER[type]] = 'N';
    // LOGMARS always has a text. Without one, it is a Code 39 with a check character.
    const command = type === 'L' ? `^B3N,Y,${values[1] ?? ''},N` : `^B${type}${upright}`;
    const { width, height } = inkOf(drawField(`^FO0,0${field.replace(BARCODE, command)}`));
    if (!width) return null;
    const step = type === 'Q' ? QR_STEP * (values[2] ?? moduleSize) : 1;
    const thickness = height - (LONG_BARS[type] ?? 0);
    return { length: Math.ceil(width / step) * step, thickness, turn: direction };
  }

  /**
   * Printers count the space or the end after a line, so lines that are centred are half a space to the left. Only a
   * line that ends with \\& is in the middle.
   */
  function shiftCentred(field, direction) {
    const font = [...field.matchAll(/\^(?:A[A-Z\d@]|FP)[^^~]*/gi)].join('').replace(/(\^A[A-Z\d@])\s*[RIB]/gi, '$1N');
    const [apart, close] = ['| |', '||'].map((text) => inkOf(drawField(`^FO0,0${font}^FD${text}`, 400)).width);
    const half = Math.round((apart - close) / 2);
    return { N: [-half, 0], R: [0, -half], I: [half, 0], B: [0, half] }[direction] ?? [0, 0];
  }

  /**
   * The lines that end with \\& and what comes after them, as two blocks: [lines, rest]. The rest has empty lines above
   * it, so that it stays where it is. Returns null if there is nothing before or after \\&.
   */
  function splitLastLine(field) {
    const upright = field.replace(/(\^A[A-Z\d@])\s*[RIB]/gi, '$1N');
    const [, before, lines, rest] = /^([^]*\^F[DV])([^^]*\\&)([^^]*\S[^^]*)$/i.exec(field) ?? [];
    if (!rest) return null;
    const heightOf = (data) =>
      inkOf(drawField(`^FO0,0${upright.replace(/(\^F[DV])[^^]*$/i, (_, code) => code + data)}`)).height;
    const height = heightOf(lines + rest);
    const least = lines.split('\\&').length - 1;
    for (let above = least; above < least + 10; above++) {
      const ending = '\\&'.repeat(above) + rest;
      if (heightOf(ending) === height) return [before + lines, before + ending];
    }
    return null;
  }

  // Only blocks of centred lines, as { turn, shift, parts }. shift is how far they have to move to the right and down.
  function measureText(field, isRight) {
    const block = find(field, 'FB');
    if (!toDots(block?.[0]) || block[3] !== 'C' || find(field, 'FP')?.[0]) return null;
    const [, parameters = ''] = [...field.matchAll(/\^A[A-Z\d@]([^^~]*)/gi)].at(-1) ?? [];
    const direction = (split(parameters)[0] ?? turn)[0];
    const isSplit = field.includes('\\&');
    const parts = isSplit && !isRight && direction !== 'I' && splitLastLine(field);
    return isSplit && !parts ? null : { turn: direction, shift: shiftCentred(field, direction), parts };
  }

  function measure(origin, field, isRight) {
    const [, kind, size] = [...field.matchAll(/\^(G[BCDEFS]|XG|IM)([^^~]*)/gi)].at(-1) ?? [];
    const graphic = kind?.toUpperCase();
    if (SMALLEST[graphic]) return isRight || origin === 'FT' ? measureGraphic(graphic, split(size)) : null;
    if (graphic === 'GS') return null;
    if (graphic) {
      const length = isRight && widthOfImage(graphic, split(size), files);
      return length ? { length, thickness: 0, turn: 'N' } : null;
    }

    if (!/\^(?:F[DV]|SN)/i.test(field)) return null;
    const [, letter, parameters] = BARCODE.exec(field) ?? [];
    const type = letter?.toUpperCase();
    return type ? measureBarcode(field, type, split(parameters), isRight) : measureText(field, isRight);
  }

  // A centred block that is narrower on both sides, if that does not change its lines
  function narrowBlock(field, missing) {
    const narrow = field.replace(/(\^FB)([^,^~]*)/i, (_, command, width) => {
      return command + (toDots(width) - 2 * missing) / unit.dots;
    });
    const [before, after] = [field, narrow].map((block) => inkOf(drawField(`^FO0,0${block}`)));
    return before.width - before.left === after.width - after.left && before.height === after.height ? narrow : field;
  }

  // The picture of a field as ^GF. The corner is that of what the picture is measured from, when it is turned.
  function placePicture(corner, field, { rows, left, top }, { width, height, turn: direction }) {
    const [length, thickness] = /[RB]/.test(direction) ? [height, width] : [width, height];
    const right = length - left - rows[0].length;
    const bottom = thickness - top - rows.length;
    const offset = { R: [bottom, left], I: [right, bottom], B: [top, right] }[direction] ?? [left, top];
    const [x, y] = corner.map((value, i) => value + offset[i]);
    const visible = turnRows(rows, direction)
      .slice(Math.max(-y, 0))
      .map((row) => row.slice(Math.max(-x, 0)));
    const others = field.replace(/\^(?:B[^Y]|FH|GS|SN)[^^~]*|\^F[DV][^^]*/gi, '');
    const graphic = visible[0]?.length ? toGraphicField(visible) : '';
    return `^LH0,0^FO${inUnit([Math.max(x, 0), Math.max(y, 0)])},0${others}${graphic}`;
  }

  // The field at the place where a printer puts it, or null if Labelize does that
  function place(name, [x, y, aligned = justification], field) {
    // Without a position, ^FT continues after the last field, and only Labelize knows where that is
    if (name === 'FT' && !(x && y)) return null;
    const isRight = aligned === '1';
    const size = measure(name, field, isRight);
    if (!size) return null;

    const isUpright = !/[RB]/.test(size.turn);
    const start = [home[0] + toDots(x), home[1] + toDots(y)];
    if (size.shift) return placeCentred(name, start, field, size, { isRight, isUpright });

    const { length, thickness, picture, turn: direction } = size;
    const [width, height] = isUpright ? [length, thickness] : [thickness, length];
    if (isRight && name === 'FO') start[0] -= width;
    // From the top left corner to where ^FT is
    const base = name === 'FT' ? [/[IB]/.test(direction) ? width : 0, /[NB]/.test(direction) ? height : 0] : [0, 0];
    if (isRight && name === 'FT') start[isUpright ? 0 : 1] -= /[IB]/.test(direction) ? -length : length;
    start.forEach((value, i) => (start[i] = value - base[i]));
    // A printer moves what would start outside the label to its edge, but cuts off what is read from there
    const isCut = [direction === 'I' || (isRight && name === 'FO' && direction === 'R'), direction === 'B'];
    const corner = start.map((value, i) => (isCut[i] ? value : Math.max(value, 0)));
    if (picture) return placePicture(corner, field, picture, { width, height, turn: direction });
    if (corner.every((value, i) => value === start[i])) return null;
    return `^LH0,0^${name}${inUnit(corner.map((value, i) => value + base[i]))},0${field}`;
  }

  function placeCentred(name, start, field, { shift, parts }, { isRight, isUpright }) {
    const moved = start.map((value, i) => value + shift[i]);
    if (isRight) return `^LH0,0^${name}${inUnit(moved)},1${field}`;
    // From the corner of the label, because Labelize ignores the minus sign of ^FO
    const corner = moved.map((value) => Math.max(value, 0));
    if (parts) return `^LH0,0^${name}${inUnit(start)},0${parts[0]}^FS^${name}${inUnit(corner)},0${parts[1]}`;
    const missing = Math.max(-moved[isUpright ? 0 : 1], 0);
    return `^LH0,0^${name}${inUnit(corner)},0${missing ? narrowBlock(field, missing) : field}`;
  }

  const commands = new RegExp(`${FIELD}|${SETUP}|\\^FS`, 'gi');
  return movePositions(zpl).replace(commands, (command, origin, position, field, code, rest) => {
    if (code) {
      follow(code.toUpperCase(), rest);
      return command;
    }
    const before = restore;
    restore = '';
    if (!origin) return command + before;

    const corner = [...home];
    const oldUnit = unit;
    for (const [, name, parameters] of field.matchAll(new RegExp(SETUP, 'gi'))) follow(name.toUpperCase(), parameters);
    const isMoved = unit.dots !== oldUnit.dots || corner.some((value, i) => value !== home[i]);
    const placed = isMoved ? null : place(origin.toUpperCase(), split(position), field);
    if (!placed) return before + command;
    restore = `^LH${inUnit(home)}`;
    return before + placed;
  });
}

module.exports = { placeFields };
