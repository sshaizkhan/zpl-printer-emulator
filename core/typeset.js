/**
 * Places fields like a printer where Labelize does not: graphics, barcodes and images that would start outside the
 * label, lines that are centred, and fields without a complete position. Some barcodes and text blocks become an image,
 * because Labelize draws them in another way.
 */
const { drawBarcode } = require('./barcode-parts');
const { widthInFont0 } = require('./font-widths');
const { indicatorOf } = require('./hex');
const { toGraphicField, turnRows } = require('./raster');
const { groupFields, originOfParts, tokenize } = require('./tokens');
const { Font, drawLines, fontOf, layOutBlock, layOutText, textOf, writeText } = require('./text-block');
const { DOTS, followUnit } = require('./units');

const DIRECTIONS = { N: [1, 0], R: [0, 1], I: [-1, 0], B: [0, -1] }; // of reading
const SMALLEST = { GB: 1, GC: 3, GD: 3, GE: 3 }; // dots
const SETUP = '\\^(MU|LH|FW|BY|CF|CI|CW|FE|FL|PA)([^^~]*)';
const FIELD = '\\^(F[OTM])([^^~]*)([^^]*(?:\\^(?!FS|FO|FT|XZ)[^^]*)*)'; // without the ^FS that ends it
const COMES_AFTER = /^(?:A@?|B[^Y]|F[BCHPR]|TB)$/; // commands that can be before ^FO, but here only after it
const PRINTS = /^(?:A@?|B[^Y]|F[BDV]|SN|TB|G[BCDEFS]|XG|IM)$/; // in a field that has a position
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

// Whether the next field with a position is a ^FT that leaves out x or y
const isContinued = (rest) => {
  const [, name, x, y] = /\^(F[OTM])([^,^~]*),?([^,^~]*)/i.exec(rest) ?? [];
  return name?.toUpperCase() === 'FT' && !(x.trim() && y.trim());
};
// From the top left corner of a field to where ^FT is. What ^FT places by its middle has a baseline from its top.
const baseOf = ({ length, thickness, baseline = thickness, turn }) =>
  ({ R: [thickness - baseline, 0], I: [length, thickness - baseline], B: [baseline, length] })[turn] ?? [0, baseline];

// The codes of ^FH that are a \\& or a part of it, as characters
function showNewLines(field) {
  const indicator = indicatorOf(tokenize(field));
  if (!indicator) return field;
  const [backslash, and] = ['5c', '26'].map((code) => `${indicator.replace(/[^\w]/g, '\\$&')}${code}`);
  return field.replace(new RegExp(`(?:\\\\|${backslash})(?:&|${and})`, 'gi'), '\\&');
}

const split = (parameters) => parameters.split(',').map((value) => value.trim().toUpperCase() || undefined);
const find = (field, code) => {
  const found = [...field.matchAll(new RegExp(`\\^${code}([^^~]*)`, 'gi'))].at(-1);
  return found && split(found[1]);
};

const MAX_INKS = 1000;
const MAX_KEY = 5000; // characters
const inks = new Map(); // what inkOf() has returned for the latest fields, by their ZPL and paper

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

// The width and height of an image in dots. files is the ZPL that stores the graphics which ^XG and ^IM recall.
function sizeOfImage(kind, values, files) {
  if (kind === 'GF') return [values[3] * 8, values[2] / values[3]];
  const nameOf = (file) => file.replace(/^.*:/, '').replace(/\..*$/, '').trim().toUpperCase();
  const [across, down] = kind === 'XG' ? [values[1] || 1, values[2] || 1] : [1, 1];
  for (const [, name, bytes, bytesPerRow] of files.matchAll(/~DG([^,~^]*),([^,]*),\s*(\d+)/gi)) {
    if (nameOf(name) === nameOf(values[0] ?? '')) return [bytesPerRow * 8 * across, (bytes / bytesPerRow) * down];
  }
  return [0, 0];
}

// Labelize leaves ^IL in the corner of the label, but it is at ^FO0,0, so ^LH moves it
const placeForm = (tokens) =>
  tokens.flatMap((token) => {
    if (token.code !== 'IL') return token;
    return [
      { text: '^FO0,0', name: '^FO', code: 'FO' },
      { ...token, name: '^IM', code: 'IM', text: `^IM${token.parameters}` },
    ];
  });

const isPosition = ({ name }) => name === '^FO' || name === '^FT';

// ^FR counts for its whole field. Labelize only reverses the graphics after it.
function moveReversal(tokens) {
  const graphic = tokens.findIndex(({ name }) => GRAPHIC.test(name));
  const reversal = graphic < 0 ? -1 : tokens.findIndex(({ name }, i) => i > graphic && name === '^FR');
  if (reversal < 0) return tokens;
  const others = tokens.filter((_, i) => i !== reversal);
  return [...others.slice(0, graphic), tokens[reversal], ...others.slice(graphic)];
}

// Labelize forgets ^LH after the first field that has no position
function addPosition(tokens) {
  const start = tokens.findIndex(({ code }) => PRINTS.test(code));
  if (start < 0 || tokens.some(isPosition)) return tokens;
  return [...tokens.slice(0, start), { text: '^FO0,0', name: '^FO', code: 'FO' }, ...tokens.slice(start)];
}

/** Moves the position to the start of its field, where ^FM counts more than ^FO and ^FT, and ^FR before its graphic. */
function movePositions(zpl) {
  const hasHome = /\^LH/i.test(zpl);
  const others = (tokens) => tokens.filter((token) => !isPosition(token));
  const fields = groupFields(tokenize(zpl))
    .map(moveReversal)
    .map((all) => {
      const origin = originOfParts(all);
      const own = all.filter(({ name }) => name !== '^FM');
      const tokens = hasHome && !origin ? addPosition(placeForm(own)) : own;
      const start = tokens.findIndex(({ code }) => COMES_AFTER.test(code));
      if (origin) return [...others(tokens.slice(0, start)), { text: `^FM${origin}` }, ...others(tokens.slice(start))];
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
 * Returns the ZPL of a label with such fields in the right place, and as typeset the [x, y] of each ^FT, also where the
 * label leaves them out. dpmm is the number of dots per mm, and draw(zpl, height, width) returns the image
 * { width, height, data } of a label, which tells how large a field is. height and width are those of the paper in dots,
 * and can be left out. isDrawn: whether zpl is needed, or only typeset.
 */
function placeFields(zpl, dpmm, draw, { isDrawn = true } = {}) {
  const files = zpl.slice(0, Math.max(zpl.search(/\^XA/i), 0));
  const moduleSize = DEFAULT_MODULE.find(([density]) => dpmm >= density)?.[1] ?? 2;
  let unit = DOTS;
  let home = [0, 0];
  let turn = 'N'; // of ^FW
  let justification = '0'; // of ^FW
  let fontHeight = 9; // of ^CF, and at first of font A
  let usual = ['A']; // the parameters of ^CF: its font, and its height and width in dots
  let ratio = 3; // of the bars, of ^BY
  let setup = ''; // commands that change the size of the fields after them
  let restore = ''; // the ^LH to go back to after a field
  const toDots = (value) => Math.round(parseFloat(value) * unit.dots) || 0;
  const inUnit = ([x, y]) => `${x / unit.dots},${y / unit.dots}`;
  const setUnit = ({ letter, conversion }) => `^MU${letter},1,${conversion}`;
  const wrap = (field) => `${files}^XA${setup}^FWN^LH0,0${field}^FS^XZ`;
  const drawField = (field, height, width) => draw(wrap(field), height, width);

  // A check draws nearly the same label many times, and most of its fields stay the same
  function inkOfField(field, height) {
    const key = `${draw.paper} ${height} ${wrap(field)}`;
    const canKeep = draw.paper && key.length < MAX_KEY && !/\^FC/i.test(key); // a clock goes on
    const ink = (canKeep && inks.get(key)) || inkOf(drawField(field, height));
    if (canKeep) inks.set(key, ink);
    if (inks.size > MAX_INKS) inks.delete(inks.keys().next().value);
    return ink;
  }

  function follow(name, parameters) {
    const values = split(parameters);
    if (name === 'MU') unit = followUnit(parameters, dpmm, unit);
    if (name === 'LH') home = [toDots(values[0]), toDots(values[1])];
    if (name === 'FW') [turn, justification] = [values[0] ?? turn, values[1] ?? justification];
    if (name === 'CF') usual = [values[0]?.[0] ?? usual[0], ...[values[1], values[2]].map(toDots)];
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
    const { width, height } = inkOfField(`^FO0,0${field.replace(BARCODE, command)}`);
    if (!width) return null;
    const step = type === 'Q' ? QR_STEP * (values[2] ?? moduleSize) : 1;
    const thickness = height - (LONG_BARS[type] ?? 0);
    return { length: Math.ceil(width / step) * step, thickness, turn: direction, advance: width };
  }

  /**
   * Printers count the space or the end after a line, so lines that are centred are half a space to the left. Only a
   * line that ends with \\& is in the middle.
   */
  function shiftCentred(field, direction) {
    const font = [...field.matchAll(/\^(?:A[A-Z\d@]|FP)[^^~]*/gi)].join('').replace(/(\^A[A-Z\d@])\s*[RIB]/gi, '$1N');
    const [apart, close] = ['H H', 'HH'].map((text) => inkOfField(`^FO0,0${font}^FD${text}`, 400).width);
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
      inkOfField(`^FO0,0${upright.replace(/(\^F[DV])[^^]*$/i, (_, code) => code + data)}`).height;
    const height = heightOf(lines + rest);
    const least = lines.split('\\&').length - 1;
    for (let above = least; above < least + 10; above++) {
      const ending = '\\&'.repeat(above) + rest;
      if (heightOf(ending) === height) return [before + lines, before + ending];
    }
    return null;
  }

  /**
   * Returns what tells the width of a character in the font of a field, without drawing all of them, or undefined where
   * that is not known. All characters of a bitmap font are as wide.
   */
  function readWidths(field) {
    const [, letter, parameters] = [...field.matchAll(/\^A([A-Z\d@])([^^~]*)/gi)].at(-1) ?? [];
    const [name, height, wide] = letter ? [letter.toUpperCase(), ...split(parameters).slice(1).map(toDots)] : usual;
    if (!/^[A-Z\d]$/.test(name)) return () => undefined; // also what is no font, such as ^CF*
    const isRenamed = new RegExp(`\\^CW\\s*${name}`, 'i').test(zpl);
    if (isRenamed || /\^FP/i.test(field)) return () => undefined;
    if (name === '0') {
      const size = wide || height;
      return (character) => (size ? widthInFont0(character, size) : undefined);
    }
    if (!/[A-H]/.test(name)) return () => undefined;
    const [one, two, three] = ['H', 'HH', 'HHH'].map(
      (text) => inkOfField(`^FO0,0${fontOf(field)}^FD${text}`, 400).width
    );
    const width = three - two;
    if (!width || Math.abs(two - one - width) > 1) return () => undefined; // they are larger than the paper
    return (character) => (/[ -~]/.test(character) ? width : undefined);
  }

  const fonts = new Map();
  function createFont(field) {
    const commands = setUnit(unit) + fontOf(field) + setUnit(DOTS); // only its size is in the unit of the field
    const key = setup + commands;
    if (!fonts.has(key))
      fonts.set(
        key,
        new Font(commands, (text, ...size) => drawField(setUnit(DOTS) + text, ...size), readWidths(field))
      );
    return fonts.get(key);
  }

  // The lengths and the direction of a text block, or null for another text. See layOutBlock().
  function readBlock(field, isRight) {
    const fixed = find(field, 'TB');
    if (fixed) {
      const [direction = directionOf(field), ...size] = fixed;
      const [width, height] = size.map((value) => toDots(value));
      return { isFixed: true, width, height, spacing: 0, align: isRight ? 'R' : 'L', indent: 0, turn: direction };
    }
    const [width, lines, spacing, align = 'L', indent] = find(field, 'FB') ?? [];
    if (!toDots(width)) return null;
    return {
      width: toDots(width),
      lines: Math.max(parseInt(lines, 10) || 1, 1),
      spacing: toDots(spacing),
      align: align[0],
      indent: toDots(indent),
      turn: directionOf(field),
    };
  }

  const directionOf = (field) => {
    const [, parameters = ''] = [...field.matchAll(/\^A[A-Z\d@]([^^~]*)/gi)].at(-1) ?? [];
    return (split(parameters)[0] ?? turn)[0];
  };

  // The size of a text, with where the baseline of its last line is
  function sizeOfText(field, isRight) {
    const font = createFont(field);
    const { ascent, pitch } = font;
    const block = readBlock(field, isRight);
    if (block?.isFixed) return { length: block.width, thickness: block.height, line: 0, turn: block.turn };
    const { width, lines = 1, spacing = 0, turn: direction = directionOf(field) } = block ?? {};
    const others = (lines - 1) * (pitch + spacing);
    return {
      length: width ?? font.widthOf(textOf(field)),
      thickness: Math.round(pitch + spacing * Math.min(lines - 1, 1) + others),
      line: block ? Math.round(pitch + spacing) : 0,
      baseline: Math.round(ascent + others),
      turn: direction,
    };
  }

  // Only blocks that Labelize does not lay out like a printer. Those of centred lines are { turn, shift, parts }: shift
  // is how far they have to move to the right and down.
  function measureText(field, isRight) {
    const direction = find(field, 'FP')?.[0];
    if (/[VR]/.test(direction)) return null;
    const layout = readBlock(field, isRight);
    const lines = layout
      ? layOutBlock(field, layout, () => createFont(field), readWidths(field))
      : layOutText(field, () => createFont(field));
    if (lines) return { ...sizeOfText(field, isRight), lines, isText: true };
    const block = find(field, 'FB');
    if (block?.[3] !== 'C' || direction) return null;
    const turned = directionOf(field);
    const written = showNewLines(field);
    const isSplit = written.includes('\\&');
    const parts = isSplit && !isRight && turned !== 'I' && splitLastLine(written);
    return isSplit && !parts ? null : { turn: turned, shift: shiftCentred(field, turned), parts };
  }

  function measure(origin, field, isRight) {
    const [, kind, size] = [...field.matchAll(/\^(G[BCDEFS]|XG|IM)([^^~]*)/gi)].at(-1) ?? [];
    const graphic = kind?.toUpperCase();
    if (SMALLEST[graphic]) return isRight || origin === 'FT' ? measureGraphic(graphic, split(size)) : null;
    if (graphic === 'GS') return null;
    if (graphic) {
      const [length, height] = isRight ? sizeOfImage(graphic, split(size), files) : [];
      return length ? { length, thickness: 0, height, turn: 'N' } : null;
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
    const [before, after] = [field, narrow].map((block) => inkOfField(`^FO0,0${block}`));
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
    const graphic = visible[0]?.length ? toGraphicField(visible) : '';
    return `^LH0,0^FO${inUnit([Math.max(x, 0), Math.max(y, 0)])},0${withoutData(field)}${graphic}`;
  }

  const withoutData = (field) => field.replace(/\^(?:B[^Y]|FH|GS|SN|[FT]B)[^^~]*|\^F[DV][^^]*/gi, '');

  // Lines as texts of their own, or as a picture if a part of them is cut off. corner: see placePicture()
  function placeLines(corner, field, { lines, thickness }, size) {
    const { width, height, turn: direction } = size;
    const { isFixed } = readBlock(field) ?? {};
    const font = createFont(field);
    const { ascent } = font;
    const texts = lines.map(({ x, y, text }) => {
      const base = y + ascent;
      const place = { R: [width - base, x], I: [width - x, height - base], B: [base, height - x] }[direction] ?? [
        x,
        base,
      ];
      return { place: place.map((value, i) => corner[i] + value), text };
    });
    const isCut = isFixed && lines.some(({ y }) => y + font.fixedPitch > thickness);
    if (isCut || directionOf(field) !== direction || texts.some(({ place }) => Math.min(...place) < 0))
      return placePicture(corner, field, drawLines(lines, font, isFixed ? thickness : null), size);
    const others = withoutData(field);
    return texts.map(({ place, text }) => `^LH0,0^FT${inUnit(place)},0${others}${writeText(text)}`).join('^FS');
  }

  // ^GS, or a field that prints nothing
  const sizeOfSymbol = (field) => {
    const { width, height } = inkOfField(`^FO0,0${field}`);
    return { length: width, thickness: height };
  };

  /**
   * Where a ^FT without coordinates goes on after a field: at the end of what ^FT places, in the direction of reading, or
   * at its start if it is justified to the right.
   */
  function endOf(name, start, field, isRight) {
    const isBarcode = BARCODE.test(field);
    const isText = !isBarcode && !/\^(?:G[BCDEFS]|XG|IM)/i.test(field);
    if (isText && !textOf(field)) return start;
    const size = isText ? sizeOfText(field, isRight) : (measure(name, field, true) ?? sizeOfSymbol(field));
    const { length, thickness, turn: direction = 'N' } = { ...size, thickness: size.height ?? size.thickness };
    const base = baseOf({ ...size, length, thickness, turn: direction });
    const along = DIRECTIONS[direction] ?? DIRECTIONS.N;
    const advance = isRight ? 0 : (size.advance ?? length);
    if (name === 'FT') return start.map((value, i) => value + along[i] * (isRight ? -length : advance));
    const left = isRight ? (/[RB]/.test(direction) ? thickness : length) : 0;
    return start.map((value, i) => value + base[i] - (i ? 0 : left) + along[i] * advance);
  }

  // The field at the place where a printer puts it, or null if Labelize does that
  function place(name, start, field, { isRight, isExplicit }) {
    const size = measure(name, field, isRight);
    if (!size) return isExplicit ? `^LH0,0^${name}${inUnit(start)},${isRight ? 1 : 0}${field}` : null;

    const isUpright = !/[RB]/.test(size.turn);
    if (size.shift) return placeCentred(name, start, field, size, { isRight, isUpright });

    const { length, thickness, picture, lines, isText, turn: direction } = size;
    const [width, height] = isUpright ? [length, thickness] : [thickness, length];
    const wanted = [...start];
    // Of a block that reads upwards, one line stays on the other side of the position
    if (isRight && name === 'FO') wanted[0] -= lines && direction === 'B' ? width - size.line : width;
    const base = name === 'FT' ? baseOf(size) : [0, 0];
    if (isRight && name === 'FT') wanted[isUpright ? 0 : 1] -= /[IB]/.test(direction) ? -length : length;
    wanted.forEach((value, i) => (wanted[i] = value - base[i]));
    // A printer moves what would start outside the label to its edge, but cuts off texts and what is read from there
    const isCut = [direction === 'I' || (isRight && name === 'FO' && direction === 'R'), direction === 'B'];
    const corner = wanted.map((value, i) => (isText || isCut[i] ? value : Math.max(value, 0)));
    if (lines) return placeLines(corner, field, size, { width, height, turn: direction });
    if (picture) return placePicture(corner, field, picture, { width, height, turn: direction });
    if (!isExplicit && corner.every((value, i) => value === wanted[i])) return null;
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

  const typeset = []; // [x, y] of each ^FT, relative to ^LH, in the unit that counts there
  let last = null; // where the last field ends, and whether Labelize knows that
  const commands = new RegExp(`${FIELD}|${SETUP}|\\^FS`, 'gi');
  const label = movePositions(zpl);
  const placed = label.replace(commands, (command, origin, position, field, code, rest, offset) => {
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
    const [x, y, aligned = justification] = split(position);
    const isRight = aligned === '1';
    const isPart = origin.toUpperCase() === 'FM';
    const name = isPart ? 'FO' : origin.toUpperCase();
    if (name === 'FT') typeset.push([x ?? 0, y ?? 0]);
    if (isMoved) {
      last = null;
      return before + command;
    }
    if (isPart && (x === 'E' || y === 'E')) return before;
    const start = [x, y].map((value, i) => (isPart ? 0 : home[i]) + toDots(value));
    const isOpen = name === 'FT' && last && !(x && y);
    if (isOpen) [x, y].forEach((value, i) => value ?? (start[i] = last.end[i]));
    if (isOpen) typeset.splice(-1, 1, inUnit(start.map((value, i) => value - home[i])).split(','));
    // Labelize goes on by itself after a text with ^FT, and counts parts of a dot
    const isExplicit = isPart || (isOpen && !(last.isKnown && !x && !y));
    const isText = !BARCODE.test(field) && !/\^(?:G[BCDEFS]|XG|IM)/i.test(field);
    const moved = isDrawn && place(name, start, field, { isRight, isExplicit: isExplicit || (isOpen && !isText) });
    last = null;
    if (isContinued(label.slice(offset + command.length))) {
      const isKnown = name === 'FT' && isText && !isRight && !(moved && moved.includes('^FH')) && textOf(field) !== '';
      last = { end: endOf(name, start, field, isRight), isKnown };
    }
    if (!moved) return before + command;
    restore = `^LH${inUnit(home)}`;
    return before + moved;
  });
  return { zpl: placed, typeset };
}

/** A label whose ^FT all have both coordinates. typeset: see placeFields(). */
function completeTypeset(zpl, typeset) {
  const fields = groupFields(tokenize(zpl));
  const positions = fields.map((tokens) => (originOfParts(tokens) ? undefined : tokens.findLast(isPosition)));
  const isTypeset = (token) => token?.name === '^FT';
  if (positions.filter(isTypeset).length !== typeset.length) return zpl;
  const complete = new Map(positions.filter(isTypeset).map((token, i) => [token, typeset[i]]));
  return fields
    .flat()
    .map((token) => {
      if (!complete.has(token)) return token.text;
      return `${token.text.slice(0, 3)}${[...complete.get(token), ...token.parameters.trimEnd().split(',').slice(2)]}`;
    })
    .join('');
}

module.exports = { completeTypeset, placeFields };
