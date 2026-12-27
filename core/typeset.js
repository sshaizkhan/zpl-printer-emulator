/**
 * Places fields like a printer where Labelize does not: graphics and EAN barcodes at ^FT, symbols, upside down
 * text blocks, lines that are centred, and fields that are justified to the right. Symbols and some barcodes become
 * an image, because Labelize draws them in another way.
 */
const { drawBarcode } = require('./barcode-parts');
const { drawStacked } = require('./databar');
const { toGraphicField, trim, turnRows } = require('./raster');

const SMALLEST = { GB: 1, GC: 3, GD: 3, GE: 3 }; // dots
const SETUP = '\\^(MU|LH|FW|BY|CF|CI|CW|FE|PA)([^^~]*)';
const FIELD = '\\^(F[OT])([^^~]*)((?:(?!\\^(?:FS|FO|FT|XZ))[^])*)'; // without the ^FS that ends it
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
// How far the long bars of these barcodes go below the others, in dots. ^FT is the bottom of the others.
const LONG_BARS = { 8: 12, 9: 13, E: 12, U: 12 };
const SYMBOL = [26, 24]; // dots that a symbol of ^GS takes, which only grows by whole factors
const SYMBOL_HEIGHT = 5 / 6; // of what Labelize draws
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

// The rows of a symbol, which Labelize draws too high
function readSymbol({ width, height, data }) {
  const rows = [];
  for (let y = 0; y < Math.floor(height * SYMBOL_HEIGHT); y++) {
    const [start, end] = [y / SYMBOL_HEIGHT, (y + 1) / SYMBOL_HEIGHT];
    const row = Array(width).fill(0);
    for (let from = Math.floor(start); from < Math.min(end, height); from++) {
      const share = Math.min(end, from + 1) - Math.max(start, from);
      for (let x = 0; x < width; x++) row[x] += share * data[(from * width + x) * 4];
    }
    rows.push(row.map((gray) => gray * SYMBOL_HEIGHT < 128));
  }
  return rows;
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

/**
 * Returns the ZPL of a label with such fields in the right place. dpmm is the number of dots per mm, and
 * draw(zpl, height) returns the image { width, height, data } of a label, which tells how large a field is. height is
 * that of the paper in dots, and can be left out.
 */
function placeFields(zpl, dpmm, draw) {
  const files = zpl.slice(0, Math.max(zpl.search(/\^XA/i), 0));
  const moduleSize = DEFAULT_MODULE.find(([density]) => dpmm >= density)?.[1] ?? 2;
  let unit = 1; // dots
  let home = [0, 0];
  let turn = 'N'; // of ^FW
  let justification = '0'; // of ^FW
  let fontHeight = 9; // of ^CF, and at first of font A
  let ratio = 3; // of the bars, of ^BY
  let setup = ''; // commands that change the size of the fields after them
  let restore = ''; // the ^LH to go back to after a field
  const toDots = (value) => Math.round(parseFloat(value) * unit) || 0;
  const inUnit = ([x, y]) => `${x / unit},${y / unit}`;
  const drawField = (field, height) => draw(`${files}^XA${setup}^FWN^LH0,0${field}^FS^XZ`, height);

  function follow(name, parameters) {
    const values = split(parameters);
    if (name === 'MU') unit = { D: 1, M: dpmm, I: dpmm * 25.4 }[values[0]] ?? unit;
    if (name === 'LH') home = [toDots(values[0]), toDots(values[1])];
    if (name === 'FW') [turn, justification] = [values[0] ?? turn, values[1] ?? justification];
    if (name === 'CF') fontHeight = toDots(values[1]) || fontHeight || toDots(values[2]);
    if (name === 'BY') ratio = parseFloat(values[1]) || ratio;
    if (name !== 'LH' && name !== 'FW') setup += `^${name}${parameters}`;
  }

  // Each of these returns { length, thickness, turn } in dots, along and across the direction of reading.
  // isDrawn tells that ^FO is the top left corner of it, also when the ZPL says ^FT. shift is how far Labelize has
  // to move it to the right and down. Without a length, only the shift counts. picture replaces the field: it is
  // { rows, left, top }, from the top left corner of what length and thickness are about, all when it is not turned.
  function measureGraphic(kind, size) {
    const [width = 0, second = 0, border = 0] = size.map((value) => toDots(value));
    const smallest = Math.max(SMALLEST[kind], kind === 'GB' ? border : 0);
    const height = kind === 'GC' ? width : second;
    return { length: Math.max(width, smallest), thickness: Math.max(height, smallest), turn: 'N', isDrawn: true };
  }

  function measureSymbol(field, [direction = turn, high, wide]) {
    const size = [toDots(wide) || toDots(high), toDots(high) || toDots(wide)];
    if (!size[0]) return null; // it is as large as the last text, which only Labelize knows
    const [length, thickness] = size.map((dots, i) => Math.max(Math.round(dots / 24), 1) * SYMBOL[i]);
    const drawn = trim(readSymbol(drawField(`^FO0,0${field.replace(/\^GS\s*[NRIB]?/i, '^GSN')}`, 3 * thickness)));
    return (
      drawn && { length, thickness, turn: direction, isDrawn: true, picture: { rows: drawn.rows, left: 0, top: 0 } }
    );
  }

  function measureStacked(field, values) {
    const [direction = 'R', variant, module = moduleSize, separator] = values; // it is turned without a parameter
    const bitmap = drawStacked(variant, Number(module), Number(separator) === 2 ? 2 : 1, () =>
      drawField(`^FO0,0${field.replace(BARCODE, `^BRN,${[variant, 1, 1, '', values[5] ?? '']}`)}`)
    );
    if (!bitmap) return null;
    const picture = { rows: bitmap, left: 0, top: 0 };
    return { length: bitmap[0].length, thickness: bitmap.length, turn: direction, isDrawn: true, picture };
  }

  const ratioOf = (field) => parseFloat(find(field, 'BY')?.[1]) || ratio;

  // The shift of a barcode with long bars at ^FT
  function shiftLongBars(type, direction) {
    const dots = LONG_BARS[type] ?? 0;
    return { N: [0, dots], B: [dots, 0] }[direction] ?? [0, 0];
  }

  function measureBarcode(origin, field, type, values, isRight) {
    const isTurned = type !== 'D' && type !== 'Q';
    const direction = isTurned ? (values[0] ?? (type === 'R' ? 'R' : turn)) : 'N';
    const barcode = drawBarcode({ type, values, field, ratio: ratioOf(field), draw: drawField });
    if (barcode) return { ...barcode, turn: direction, isDrawn: true };
    const shift = origin === 'FT' ? shiftLongBars(type, direction) : [0, 0];
    if (!isRight) return shift.some(Boolean) ? { turn: direction, shift } : null;
    const upright = [...values];
    if (isTurned) upright[0] = 'N';
    if (TEXT_PARAMETER[type]) upright[TEXT_PARAMETER[type]] = 'N';
    // LOGMARS always has a text. Without one, it is a Code 39 with a check character.
    const command = type === 'L' ? `^B3N,Y,${values[1] ?? ''},N` : `^B${type}${upright}`;
    const { width, height } = inkOf(drawField(`^FO0,0${field.replace(BARCODE, command)}`));
    if (!width) return null;
    const step = type === 'Q' ? QR_STEP * (values[2] ?? moduleSize) : 1;
    const thickness = height - (LONG_BARS[type] ?? 0);
    return { length: Math.ceil(width / step) * step, thickness, turn: direction, shift };
  }

  /**
   * The shift of an upside down block. Its first line belongs where the first line of the upright block is when that
   * is turned: around its position with ^FT, and in its place with ^FO.
   */
  function shiftBlock(origin, field, upright, { length, thickness }) {
    const isTypeset = origin === 'FT';
    const base = isTypeset ? thickness + 40 : 0;
    const height = base + thickness + 80;
    const start = inkOf(drawField(`^${origin}${inUnit([0, base])}${upright}`, height));
    const end = inkOf(drawField(`^FWI^${origin}${inUnit([isTypeset ? length : 0, 0])}${field}`, height));
    if (!start.height || !end.height) return [0, 0];
    return [0, (isTypeset ? base : thickness) - start.top - end.height];
  }

  /**
   * The shift of a text from right to left that is justified to the right. Its last letter ends about 0.7 letters
   * before its position, as measured with Labelary. Labelize starts it as far after its position, or, upside down
   * and upwards at ^FO, ends it there.
   */
  function shiftBackwards(origin, upright, { turn: direction, thickness, letterWidth, gap }) {
    // Drawn from left to right, so that it does not leave the label
    const { left, width } = inkOf(drawField(`^FO0,0${upright.replace(/\^FP\s*R/gi, '^FPH')}`, 2 * thickness + 40));
    if (!width) return [0, 0];
    const length = width - left;
    let along = Math.round(length + gap - 1.47 * letterWidth);
    if (/[IB]/.test(direction)) along = origin === 'FO' ? Math.round(0.7 * letterWidth) - 1 - length : -along;
    return /[RB]/.test(direction) ? [0, along] : [along, 0];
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
  function splitLastLine(field, upright) {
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

  function measureText(origin, field, isRight) {
    const [, name, parameters = ''] = [...field.matchAll(/\^A([A-Z\d@])([^^~]*)/gi)].at(-1) ?? [];
    const [direction = turn, high, wide] = split(parameters);
    const text = { turn: direction[0], thickness: (name && (toDots(high) || toDots(wide))) || fontHeight };
    const upright = field.replace(/(\^A[A-Z\d@])\s*[RIB]/gi, '$1N');
    const [flow, gap] = find(field, 'FP') ?? [];
    const block = find(field, 'FB');
    if (toDots(block?.[0])) {
      const isUpsideDown = text.turn === 'I' && !/^[VR]/.test(flow);
      const isPlaced = isRight && (origin === 'FT' || /[RB]/.test(text.turn) || isUpsideDown);
      const isCentred = block[3] === 'C' && !flow && !field.includes('\\&');
      const parts = block[3] === 'C' && !flow && !isRight && !isUpsideDown && splitLastLine(field, upright);
      if (parts) return { turn: text.turn, shift: shiftCentred(field, text.turn), parts, isCentred: true };
      if (!isUpsideDown && !isPlaced && !isCentred) return null;
      const lines = Math.max(parseInt(block[1], 10) || 1, 1);
      const size = { ...text, length: toDots(block[0]), thickness: lines * (text.thickness + toDots(block[2])) };
      const shifts = [
        isUpsideDown ? shiftBlock(origin, field, upright, size) : [0, 0],
        isCentred ? shiftCentred(field, text.turn) : [0, 0],
      ];
      const shift = [0, 1].map((i) => shifts[0][i] + shifts[1][i]);
      return {
        ...(isUpsideDown || isPlaced ? size : { turn: text.turn }),
        shift,
        isCentred,
        keeps: isRight && !isPlaced,
      };
    }
    if (!isRight) return null;
    if (flow?.[0] === 'R') {
      const letterWidth = (name && toDots(wide)) || text.thickness;
      return {
        turn: text.turn,
        shift: shiftBackwards(origin, upright, { ...text, letterWidth, gap: toDots(gap) }),
      };
    }
    if (origin === 'FO' && !/[RB]/.test(text.turn)) return null; // Labelize does this
    if (find(field, 'TB') || flow?.[0] === 'V') return null; // these are as long as Labelize says

    // A line after the text shows where it ends, because its last letter can be a space
    const base = 2 * text.thickness + 40;
    const start = `^FT0,${base / unit}`;
    const [end, begin] = [`${start}${upright}^FS^FT`, start].map(
      (field) => inkOf(drawField(`${field}^A0N,${40 / unit}^FD|`, base + 20)).width
    );
    return end > begin ? { ...text, length: end - begin } : null;
  }

  function measure(origin, field, isRight) {
    const [, kind, size] = [...field.matchAll(/\^(G[BCDEFS]|XG|IM)([^^~]*)/gi)].at(-1) ?? [];
    const graphic = kind?.toUpperCase();
    if (SMALLEST[graphic]) return isRight || origin === 'FT' ? measureGraphic(graphic, split(size)) : null;
    if (graphic === 'GS') return measureSymbol(field, split(size));
    if (graphic) {
      const length = isRight && widthOfImage(graphic, split(size), files);
      return length ? { length, thickness: 0, turn: 'N' } : null;
    }

    if (!/\^(?:F[DV]|SN)/i.test(field)) return null;
    const [, letter, parameters] = BARCODE.exec(field) ?? [];
    const type = letter?.toUpperCase();
    const stacked = type === 'R' ? measureStacked(field, split(parameters)) : null;
    if (stacked) return stacked;
    return type ? measureBarcode(origin, field, type, split(parameters), isRight) : measureText(origin, field, isRight);
  }

  // A centred block that is narrower on both sides, if that does not change its lines
  function narrowBlock(field, missing) {
    const narrow = field.replace(/(\^FB)([^,^~]*)/i, (_, command, width) => {
      return command + (toDots(width) - 2 * missing) / unit;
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

    const { length = 0, thickness = 0, turn: direction, isDrawn, shift = [0, 0], picture } = size;
    const isUpright = !/[RB]/.test(direction);
    const [width, height] = isUpright ? [length, thickness] : [thickness, length];
    let left = home[0] + toDots(x);
    let top = home[1] + toDots(y);
    if (size.keeps) return `^LH0,0^${name}${inUnit([left + shift[0], top])},1${field}`; // Labelize justifies it
    if (isRight && name === 'FO') left -= width;
    if (isRight && name === 'FT') {
      const back = /[IB]/.test(direction) ? -length : length;
      if (isUpright) left -= back;
      else top -= back;
    }
    if (isDrawn && name === 'FT') {
      if (/[IB]/.test(direction)) left -= width;
      if (/[NB]/.test(direction)) top -= height;
    }
    // A printer moves what would start outside the label to its edge
    // but not a picture whose text goes to the left or upwards, which is cut off
    const isCut = [picture && direction === 'I', picture && direction === 'B'];
    const start = [left, top].map((value, i) => (isCut[i] ? value : Math.max(value, 0)) + shift[i]);
    const corner = start.map((value) => Math.max(value, 0));
    // From the corner of the label, because Labelize ignores the minus sign of ^FO
    if (picture) return placePicture(start, field, picture, { width, height, turn: direction });
    if (size.parts) {
      const [lines, rest] = size.parts;
      const old = [left, top].map((value) => Math.max(value, 0));
      return `^LH0,0^${name}${inUnit(old)},0${lines}^FS^${name}${inUnit(corner)},0${rest}`;
    }
    const missing = size.isCentred && Math.max(-start[isUpright ? 0 : 1], 0);
    return `^LH0,0^${isDrawn ? 'FO' : name}${inUnit(corner)},0${missing ? narrowBlock(field, missing) : field}`;
  }

  return zpl.replace(new RegExp(`${FIELD}|${SETUP}|\\^FS`, 'gi'), (command, origin, position, field, code, rest) => {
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
    const isMoved = unit !== oldUnit || corner.some((value, i) => value !== home[i]);
    const placed = isMoved ? null : place(origin.toUpperCase(), split(position), field);
    if (!placed) return before + command;
    restore = `^LH${inUnit(home)}`;
    return before + placed;
  });
}

module.exports = { placeFields };
