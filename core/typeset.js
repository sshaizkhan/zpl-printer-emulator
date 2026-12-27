/**
 * Places fields like a printer where Labelize does not: graphics and EAN barcodes at ^FT, symbols, upside down
 * text blocks, fields that are justified to the right, and the stacked kinds of GS1 DataBar, which become an
 * image with rows of the right height.
 */
const { drawStacked, toGraphicField } = require('./databar');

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
const QR_MARGIN = 3; // modules that a printer leaves free at the right side of ^BQ
// How far the long bars of these barcodes go below the others, in dots. ^FT is the bottom of the others.
const LONG_BARS = { 8: 12, 9: 13, E: 12, U: 12 };
const SYMBOL = [26, 24]; // dots that a symbol of ^GS takes, which only grows by whole factors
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
    if (name !== 'LH' && name !== 'FW') setup += `^${name}${parameters}`;
  }

  // Each of these returns { length, thickness, turn } in dots, along and across the direction of reading.
  // isDrawn tells that ^FO is the top left corner of it, also when the ZPL says ^FT. shift is how far Labelize has
  // to move it to the right and down. Without a length, only the shift counts.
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
    const [width, height] = /[RB]/.test(direction) ? [thickness, length] : [length, thickness];
    // It is in the corner where reading starts. Labelize leaves some space there.
    const space = 20;
    const ink = inkOf(drawField(`^FW${direction}^FO${inUnit([space, space])}${field}`, 2 * (width + height)));
    if (!ink.width) return null;
    const left = /[RI]/.test(direction) ? width - (ink.width - space) : space - ink.left;
    const top = /[IB]/.test(direction) ? height - (ink.height - space) : space - ink.top;
    return { length, thickness, turn: direction, isDrawn: true, shift: [left, top] };
  }

  function measureStacked(field, values) {
    const [direction = 'R', variant, module = moduleSize, separator] = values; // it is turned without a parameter
    const bitmap = drawStacked(variant, Number(module), Number(separator) === 2 ? 2 : 1, () =>
      drawField(`^FO0,0${field.replace(BARCODE, `^BRN,${[variant, 1, 1, '', values[5] ?? '']}`)}`)
    );
    if (!bitmap) return null;
    const others = field.replace(/\^(?:BR|FH)[^^~]*|\^F[DV][^^]*/gi, '');
    const image = others + toGraphicField(bitmap, direction);
    return { length: bitmap[0].length, thickness: bitmap.length, turn: direction, isDrawn: true, field: image };
  }

  // The shift of a barcode with long bars at ^FT
  function shiftLongBars(type, direction) {
    const dots = LONG_BARS[type] ?? 0;
    return { N: [0, dots], B: [dots, 0] }[direction] ?? [0, 0];
  }

  function measureBarcode(origin, field, type, values, isRight) {
    const isTurned = type !== 'D' && type !== 'Q';
    const direction = isTurned ? (values[0] ?? (type === 'R' ? 'R' : turn)) : 'N';
    const shift = origin === 'FT' ? shiftLongBars(type, direction) : [0, 0];
    if (!isRight) return shift.some(Boolean) ? { turn: direction, shift } : null;
    const upright = [...values];
    if (isTurned) upright[0] = 'N';
    if (TEXT_PARAMETER[type]) upright[TEXT_PARAMETER[type]] = 'N';
    const { width, height } = inkOf(drawField(`^FO0,0${field.replace(BARCODE, `^B${type}${upright}`)}`));
    const margin = type === 'Q' ? QR_MARGIN * (values[2] ?? moduleSize) : 0;
    return width ? { length: width + margin, thickness: height, turn: direction, shift } : null;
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

  // The shift of a text from right to left that is justified to the right. Its first letter stands before its
  // position instead of after it, and the text goes on from there.
  function shiftBackwards(origin, field, upright, { turn: direction, thickness, letterWidth, gap }) {
    // Drawn from left to right, so that it does not leave the label
    const forwards = upright.replace(/\^FP\s*R/gi, '^FPH');
    const height = 2 * thickness + 40;
    const text = inkOf(drawField(`^FO0,0${forwards}`, height));
    const hasCodes = find(field, 'FH');
    const first = forwards.replace(
      hasCodes ? /(\^(?:F[DV]|SN)(?:_[\dA-F]{2}|.))[^^]*/i : /(\^(?:F[DV]|SN).)[^^]*/i,
      '$1'
    );
    const letter = inkOf(drawField(`^FO0,0${first}`, height));
    if (!text.width || !letter.width) return [0, 0];
    const rest = text.width - letter.width - letterWidth + gap;
    const isBack = /[IB]/.test(direction);
    const along = isBack ? -(rest + (origin === 'FO' ? Math.round(0.77 * letterWidth) : 0)) : rest;
    return /[RB]/.test(direction) ? [0, along] : [along, 0];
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
      if (!isUpsideDown && (!isRight || (origin === 'FO' && !/[RB]/.test(text.turn)))) return null;
      const lines = Math.max(parseInt(block[1], 10) || 1, 1);
      const size = { ...text, length: toDots(block[0]), thickness: lines * (text.thickness + toDots(block[2])) };
      return isUpsideDown ? { ...size, shift: shiftBlock(origin, field, upright, size) } : size;
    }
    if (!isRight) return null;
    if (flow?.[0] === 'R') {
      const letterWidth = (name && toDots(wide)) || text.thickness;
      return {
        turn: text.turn,
        shift: shiftBackwards(origin, field, upright, { ...text, letterWidth, gap: toDots(gap) }),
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

  // The field at the place where a printer puts it, or null if Labelize does that
  function place(name, [x, y, aligned = justification], field) {
    // Without a position, ^FT continues after the last field, and only Labelize knows where that is
    if (name === 'FT' && !(x && y)) return null;
    const isRight = aligned === '1';
    const size = measure(name, field, isRight);
    if (!size) return null;

    const { length = 0, thickness = 0, turn: direction, isDrawn, shift = [0, 0] } = size;
    const isUpright = !/[RB]/.test(direction);
    const [width, height] = isUpright ? [length, thickness] : [thickness, length];
    let left = home[0] + toDots(x);
    let top = home[1] + toDots(y);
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
    const corner = [left, top].map((start, i) => Math.max(Math.max(start, 0) + shift[i], 0));
    // From the corner of the label, because Labelize ignores the minus sign of ^FO
    return `^LH0,0^${isDrawn ? 'FO' : name}${inUnit(corner)},0${size.field ?? field}`;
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
