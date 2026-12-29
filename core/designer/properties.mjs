/** What can be set for each kind of field, and what dragging its handles does. */
import { BARCODES, DATABAR_TYPES, isTurnable, sampleOfDatabar } from './barcodes.mjs';
import * as edit from './edit.mjs';
import { LIMITS, resizeGraphicField, sizeOfGraphicField } from './image.mjs';
import { describeSlot, nextSlot, openSlot, slotName } from './slots.mjs';
import { barcodeOf, boxStyle, correctionOf, isRecall, lengthsOf, parametersOf } from './parse.mjs';

export const FONTS = [
  ['0', '0: smooth, any size'],
  ...Object.entries({ A: 9, B: 11, C: 18, D: 18, E: 28, F: 26, G: 60, H: 21 }).map(([font, height]) => [
    font,
    `${font}: bitmap, ${height} dots`,
  ]),
];
const ROTATIONS = [
  ['N', '0°'],
  ['R', '90°'],
  ['I', '180°'],
  ['B', '270°'],
];
const ALIGNMENTS = [
  ['L', 'Left'],
  ['C', 'Center'],
  ['R', 'Right'],
  ['J', 'Justified'],
];
const COLORS = [
  ['B', 'Black'],
  ['W', 'White'],
];

const number = (value, fallback) => {
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const limit = ({ min = 1, max = Infinity }, value) => Math.min(max, Math.max(min, Math.round(value)));
const has = (field, code) => field.tokens.some((token) => token.code === code);

// The rotation that counts without one in the command
const defaultRotation = ({ settings }) => settings.FW[0];

/** The font of a text: that of ^A or ^A@, and else that of ^CF. One of ^A@ is a file, such as E:ARIAL.TTF. */
function readFont(field) {
  if (has(field, 'A@')) {
    const [rotation, , , file] = parametersOf(field.tokens, 'A@');
    const [, height, width] = lengthsOf(field.tokens, 'A@');
    return {
      font: file?.toUpperCase() ?? '',
      rotation: rotation?.toUpperCase() || defaultRotation(field),
      height: number(height, 15),
      width: number(width, 0),
    };
  }
  const [first = ''] = parametersOf(field.tokens, 'A');
  const [, height, width] = lengthsOf(field.tokens, 'A');
  const [name, defaultHeight, defaultWidth] = field.settings.CF;
  const own = has(field, 'A');
  return {
    font: (own && first[0]?.toUpperCase()) || name,
    rotation: first[1]?.toUpperCase() || defaultRotation(field),
    height: number(own ? height : defaultHeight, defaultHeight) || defaultWidth,
    width: number(own ? width : defaultWidth, 0),
  };
}

function writeFont(zpl, field, changes) {
  const { font, rotation, ...size } = { ...readFont(field), ...changes };
  const own = field.tokens.findLast((token) => token.code === 'A' || token.code === 'A@');
  const [height, width] = [size.height, size.width].map((dots) => edit.lengthFor(field, own?.code, dots));
  const [code, parameters] =
    font.length === 1 ? ['A', [font + rotation, height, width || '']] : ['A@', [rotation, height, width || '', font]];
  if (own && own.code !== code)
    return edit.replaceCommand(zpl, own, `^${code}${parameters.join(',').replace(/,+$/, '')}`);
  return edit.setParameters(zpl, field, code, parameters);
}

const fontProperty = (name, options) => ({
  ...options,
  get: (field) => readFont(field)[name],
  set: (zpl, field, value) => writeFont(zpl, field, { [name]: value }),
});

// Change parameters that are lengths in dots
const setLengths = (zpl, field, code, changes) =>
  edit.setParameters(
    zpl,
    field,
    code,
    Object.fromEntries(Object.entries(changes).map(([index, dots]) => [index, edit.lengthFor(field, code, dots)]))
  );

// A parameter of a command
const parameter = (code, index, { fallback, ...options }) => ({
  ...options,
  get: (field) => {
    if (options.type === 'length') return number(lengthsOf(field.tokens, code)[index], fallback);
    const value = parametersOf(field.tokens, code)[index];
    return options.type === 'select' ? value?.toUpperCase() || fallback : number(value, fallback);
  },
  set: (zpl, field, value) =>
    options.type === 'length'
      ? setLengths(zpl, field, code, { [index]: value })
      : edit.setParameters(zpl, field, code, { [index]: value }),
});

const POSITION = ['x', 'y'].map((axis) => ({
  id: axis,
  label: axis.toUpperCase(),
  type: 'length',
  min: 0,
  get: (field) => field[axis],
  set: (zpl, field, value) =>
    edit.moveFields(zpl, [{ field, dx: 0, dy: 0, [`d${axis}`]: value - field[axis], isTyped: true }]),
}));

const CONTENT = {
  id: 'content',
  label: 'Text',
  type: 'content',
  get: edit.readContent,
  set: (zpl, field, value, { delimiters } = {}) => edit.writeContent(zpl, field, value, { delimiters }),
};

const REVERSED = {
  id: 'reversed',
  label: 'White on black areas',
  type: 'toggle',
  get: (field) => has(field, 'FR'),
  set: (zpl, field, value) => (value ? edit.addCommand(zpl, field, '^FR') : edit.removeCommand(zpl, field, 'FR')),
};

const SLOT = {
  id: 'slot',
  label: 'Filled in when printed (^FN)',
  type: 'toggle',
  get: (field) => !!openSlot(field),
  set: (zpl, field, value, { fields, prompt, content = '', delimiters }) =>
    value ? edit.toSlot(zpl, field, nextSlot(fields), prompt) : edit.fromSlot(zpl, field, content, delimiters),
};
const SLOT_NUMBER = {
  id: 'slotNumber',
  label: 'Number (^FN)',
  type: 'number',
  min: 0,
  max: 9999,
  waits: true, // its first digits can be the number of another field
  get: ({ slot }) => slot.number,
  set: (zpl, field, value) => edit.setSlot(zpl, field, { number: value }),
};
const SLOT_PROMPT = {
  id: 'slotPrompt',
  label: 'Name',
  type: 'text',
  get: ({ slot }) => slot.prompt,
  set: (zpl, field, value) => edit.setSlot(zpl, field, { prompt: value }),
};
/** What a text or barcode prints: a text of its own, or what a label gives to a stored format. */
function contentOf(field, content) {
  if (openSlot(field)) return [SLOT_PROMPT, SLOT_NUMBER, SLOT];
  if (field.slot) return [content, SLOT_NUMBER];
  return has(field, 'SN') || has(field, 'FC') ? [content] : [content, SLOT];
}

const TEXT = [
  fontProperty('font', { id: 'font', label: 'Font', type: 'select', options: FONTS, wide: true }),
  fontProperty('height', { id: 'fontHeight', label: 'Height', type: 'length', min: 1 }),
  fontProperty('width', { id: 'fontWidth', label: 'Width', type: 'length', min: 0, empty: 'Auto' }),
  {
    ...fontProperty('rotation', { id: 'rotation', label: 'Rotation', type: 'buttons', options: ROTATIONS }),
    applies: (field) => !has(field, 'TB'),
  },
  {
    id: 'block',
    label: 'Wrap in a text box',
    type: 'toggle',
    applies: (field) => !has(field, 'TB') && !has(field, 'SN') && !has(field, 'FC'),
    get: (field) => has(field, 'FB'),
    set: (zpl, field, value, { width = 200 } = {}) =>
      edit.setBlock(zpl, field, value ? `^FB${edit.lengthFor(field, 'FB', Math.max(width, 20))},2,0,L` : null),
  },
];
// The direction, which is the first parameter of a command
const turning = (code) => ({
  id: 'rotation',
  label: 'Rotation',
  type: 'buttons',
  options: ROTATIONS,
  get: (field) => /^[NRIB]/i.exec(parametersOf(field.tokens, code)[0])?.[0].toUpperCase() ?? defaultRotation(field),
  set: (zpl, field, value) => edit.setParameters(zpl, field, code, { 0: value }),
});
const BLOCK = [
  parameter('FB', 0, { id: 'blockWidth', label: 'Box width', type: 'length', min: 1, fallback: 0 }),
  parameter('FB', 1, { id: 'lines', label: 'Lines', type: 'number', min: 1, max: 9999, fallback: 1 }),
  parameter('FB', 3, { id: 'align', label: 'Align', type: 'buttons', options: ALIGNMENTS }),
];
// Like a select, but shown as buttons
BLOCK[2].get = (field) => parametersOf(field.tokens, 'FB')[3]?.toUpperCase() || 'L';

// ^TB, which has a height instead of lines
const TEXT_BLOCK = [
  turning('TB'),
  parameter('TB', 1, { id: 'blockWidth', label: 'Box width', type: 'length', min: 1, fallback: 1 }),
  parameter('TB', 2, { id: 'blockHeight', label: 'Box height', type: 'length', min: 1, fallback: 1 }),
];
const COUNTER = [
  parameter('SN', 1, { id: 'step', label: 'Add for each label', type: 'number', min: -99999, max: 99999, fallback: 1 }),
  {
    id: 'zeros',
    label: 'Keep leading zeros',
    type: 'toggle',
    get: (field) => parametersOf(field.tokens, 'SN')[2]?.toUpperCase() === 'Y',
    set: (zpl, field, value) => edit.setParameters(zpl, field, 'SN', { 2: value ? 'Y' : 'N' }),
  },
];
const CLOCK_FORMATS = [
  ['%d.%m.%Y', '31.12.2026'],
  ['%d/%m/%Y', '31/12/2026'],
  ['%m/%d/%Y', '12/31/2026'],
  ['%Y-%m-%d', '2026-12-31'],
  ['%Y-%m-%d %H:%M', '2026-12-31 14:30'],
  ['%H:%M', '14:30'],
  ['%I:%M %p', '02:30 PM'],
];
const CLOCK = {
  id: 'clock',
  label: 'Format',
  type: 'select',
  wide: true,
  optionsFor: (value) =>
    CLOCK_FORMATS.some(([format]) => format === value) ? CLOCK_FORMATS : [[value, 'Other'], ...CLOCK_FORMATS],
  get: edit.readContent,
  set: (zpl, field, value) => edit.writeContent(zpl, field, value),
};
const SYMBOLS = [
  ['A', 'Registered trademark'],
  ['B', 'Copyright'],
  ['C', 'Trademark'],
  ['D', 'UL approval'],
  ['E', 'CSA approval'],
];
const SYMBOL = [
  {
    ...CLOCK,
    id: 'symbol',
    label: 'Symbol',
    optionsFor: () => SYMBOLS,
    get: (field) => edit.readContent(field).trim()[0]?.toUpperCase() ?? 'A',
  },
  parameter('GS', 1, { id: 'height', label: 'Height', type: 'length', min: 1, fallback: 10 }),
  parameter('GS', 2, { id: 'width', label: 'Width', type: 'length', min: 1, fallback: 10 }),
];

function textProperties(field) {
  return [
    ...(has(field, 'FC') ? [CLOCK] : []),
    ...contentOf(field, has(field, 'SN') ? { ...CONTENT, label: 'First value' } : CONTENT),
    ...TEXT.filter(({ applies }) => !applies || applies(field)),
    ...(has(field, 'SN') ? COUNTER : []),
    ...(has(field, 'TB') ? TEXT_BLOCK : has(field, 'FB') ? BLOCK : []),
  ];
}

const moduleWidth = ({ settings }) => settings.BY[0];

// The height of the bars, which can come from ^BY
function barHeight(field) {
  const { code } = barcodeOf(field);
  return number(lengthsOf(field.tokens, code)[BARCODES[code].height], field.settings.BY[2]);
}

function barcodeProperties(field) {
  const { code } = barcodeOf(field);
  const known = BARCODES[code];
  const options = Object.entries(BARCODES).map(([value, { label }]) => [value, label]);
  const flag = (index, fallback) => ({
    type: 'toggle',
    get: () => (parametersOf(field.tokens, code)[index]?.toUpperCase() || fallback) === 'Y',
    set: (zpl, of, value) => edit.setParameters(zpl, of, code, { [index]: value ? 'Y' : 'N' }),
  });
  return [
    ...contentOf(field, { ...CONTENT, label: 'Data' }),
    {
      id: 'type',
      label: 'Type',
      type: 'select',
      wide: true,
      options: known ? options : [[code, `Other (^${code})`], ...options],
      get: () => code,
      set: edit.changeBarcode,
    },
    known?.type && {
      ...parameter(code, known.type, { fallback: '1', type: 'select' }),
      id: 'kind',
      label: 'Kind',
      wide: true,
      options: DATABAR_TYPES,
      set: (zpl, of, value) => {
        const data = of.tokens.findLast((token) => token.code === 'FD');
        const isSample = DATABAR_TYPES.some(([type]) => sampleOfDatabar(type) === data?.parameters);
        const changed = isSample ? edit.replaceCommand(zpl, data, `^FD${sampleOfDatabar(value)}`) : zpl;
        return edit.setParameters(changed, of, code, { [known.type]: value }); // before the data, so it did not move
      },
    },
    known?.text && {
      ...parameter(code, known.height, { type: 'length', min: 1 }),
      id: 'barHeight',
      label: 'Bar height',
      get: barHeight,
    },
    // Without it, the height of ^BY is that of all rows together
    code === 'B7' && {
      ...parameter(code, known.height, { type: 'length', min: 1, fallback: 0 }),
      id: 'barHeight',
      label: 'Row height',
      empty: 'Auto',
    },
    known?.height && {
      id: 'moduleWidth',
      label: 'Thinnest bar (dots)',
      type: 'number',
      min: 1,
      max: 10,
      get: moduleWidth,
      set: (zpl, of, value) => edit.setBarcodeSize(zpl, of, { width: value }),
    },
    known?.module && {
      ...parameter(code, known.module, { fallback: 1, type: known.module === known.inUnits ? 'length' : 'number' }),
      id: 'module',
      label: known.type ? 'Thinnest bar (dots)' : 'Square (dots)',
      type: 'number',
      min: 1,
      max: known.max,
    },
    code === 'BQ' &&
      !openSlot(field) && {
        id: 'correction',
        label: 'Error correction',
        type: 'select',
        options: [
          ['L', '7%'],
          ['M', '15%'],
          ['Q', '25%'],
          ['H', '30%'],
        ],
        get: correctionOf,
        set: edit.setCorrection,
      },
    isTurnable(code) && turning(code),
    known?.text && { ...flag(known.text, 'Y'), id: 'text', label: 'Show the data as text' },
    known?.text && { ...flag(known.above, 'N'), id: 'above', label: 'Text above the bars' },
  ].filter(Boolean);
}

const size = (code, [width, height, thickness, color]) =>
  [
    parameter(code, width, {
      id: 'width',
      label: height === undefined ? 'Diameter' : 'Width',
      type: 'length',
      min: 1,
      fallback: 1,
    }),
    height !== undefined &&
      parameter(code, height, { id: 'height', label: 'Height', type: 'length', min: 1, fallback: 1 }),
    parameter(code, thickness, { id: 'thickness', label: 'Line width', type: 'length', min: 1, fallback: 1 }),
    code === 'GB' &&
      parameter(code, 4, {
        id: 'rounding',
        label: 'Rounded corners (0-8)',
        type: 'number',
        min: 0,
        max: 8,
        fallback: 0,
      }),
    parameter(code, color, { id: 'color', label: 'Color', type: 'select', options: COLORS, fallback: 'B' }),
  ].filter(Boolean);

const SHAPES = {
  box: ['GB', size('GB', [0, 1, 2, 3])],
  circle: ['GC', size('GC', [0, undefined, 1, 2])],
  ellipse: ['GE', size('GE', [0, 1, 2, 3])],
  diagonal: [
    'GD',
    [
      ...size('GD', [0, 1, 2, 3]),
      parameter('GD', 4, {
        id: 'direction',
        label: 'Direction',
        type: 'select',
        options: [
          ['R', 'Up: /'],
          ['L', 'Down: \\'],
        ],
        fallback: 'R',
      }),
    ],
  ],
};

const imageToken = (field) => field.tokens.findLast(({ code }) => /^(?:GF|XG|IM)$/.test(code));

// ^XG prints a stored graphic up to 10 times as large. ^IM cannot, but prints the same otherwise.
function setMagnification(zpl, field, [across, down]) {
  const token = imageToken(field);
  const [file] = parametersOf([token], token.code);
  return edit.replaceCommand(zpl, token, `^XG${file},${across},${down}`);
}
const magnificationOf = (field) => {
  const { code } = imageToken(field);
  return code === 'XG'
    ? parametersOf(field.tokens, 'XG')
        .slice(1, 3)
        .concat(1, 1)
        .slice(0, 2)
        .map((value) => number(value, 1))
    : [1, 1];
};
const setImageSize = async (zpl, field, size) =>
  edit.replaceCommand(zpl, imageToken(field), await resizeGraphicField(imageToken(field), size));

function imageProperties(field) {
  const token = imageToken(field);
  if (token.code !== 'GF') {
    return ['Times wider', 'Times higher'].map((label, i) => ({
      id: ['width', 'height'][i],
      label,
      type: 'number',
      min: 1,
      max: 10,
      get: () => magnificationOf(field)[i],
      set: (zpl, of, value) =>
        setMagnification(
          zpl,
          of,
          magnificationOf(of).map((old, j) => (i === j ? value : old))
        ),
    }));
  }
  const drawn = sizeOfGraphicField(token);
  if (!drawn) return [];
  return ['width', 'height'].map((side) => ({
    id: side,
    label: side === 'width' ? 'Width' : 'Height',
    type: 'length',
    ...LIMITS,
    waits: true,
    get: () => drawn[side],
    set: (zpl, of, value) => {
      const factor = value / drawn[side];
      return setImageSize(zpl, of, {
        width: limit(LIMITS, drawn.width * factor),
        height: limit(LIMITS, drawn.height * factor),
      });
    },
  }));
}

/** By how much dragging a handle stretches an image: [across, down]. The corner keeps its proportions. */
export function stretchOf(field, handle, { dx, dy, drawn }) {
  const token = imageToken(field);
  const { width, height } = drawn;
  // How far the pointer went along the diagonal
  const along = 1 + (dx * width + dy * height) / (width * width + height * height);
  const wanted = { e: [1 + dx / width, 1], s: [1, 1 + dy / height], se: [along, along] }[handle];
  if (token.code !== 'GF')
    return magnificationOf(field).map((old, i) => limit({ min: 1, max: 10 }, old * wanted[i]) / old);
  const size = sizeOfGraphicField(token);
  const sides = [size.width, size.height];
  if (handle !== 'se') return wanted.map((factor, i) => limit(LIMITS, sides[i] * factor) / sides[i]);
  const factor = Math.min(Math.max(along, LIMITS.min / Math.min(...sides)), LIMITS.max / Math.max(...sides));
  return [factor, factor];
}

// The values that a label gives to the format that a field recalls
const givenProperties = ({ given }) =>
  given.map(({ field, prompt }, i) => ({
    ...CONTENT,
    id: `value${i}`,
    label: `${describeSlot({ ...field.slot, prompt })} (${slotName(field.slot.number)})`,
    get: (_, delimiters) => CONTENT.get(field, delimiters),
    set: (zpl, _, value, options) => CONTENT.set(zpl, field, value, options),
  }));

/**
 * The properties of a field. Each is { id, label, type, get, set }, with options, min and max where they apply:
 * - type: content, text, length (in dots), number, select, buttons or toggle
 * - get(field, delimiters) returns the value
 * - set(zpl, field, value, { fields, width, prompt, content, delimiters }) returns the new ZPL, or a promise of it for
 *   an image.
 *   width is that of the drawn field. prompt and content are the new name or text of a field when slot is changed.
 * - waits: whether only the whole value counts, and not each key
 */
export function propertiesOf(field) {
  if (isRecall(field)) return givenProperties(field);
  if (field.isFixed) return [{ ...CONTENT, label: 'Value' }, SLOT_NUMBER];
  if (field.kind === 'text') return [...POSITION, ...textProperties(field), REVERSED];
  if (field.kind === 'symbol') return [...POSITION, ...SYMBOL, REVERSED];
  if (field.kind === 'barcode') return [...POSITION, ...barcodeProperties(field)];
  if (field.kind in SHAPES) return [...POSITION, ...SHAPES[field.kind][1], REVERSED];
  return [...POSITION, ...(field.kind === 'image' ? [...imageProperties(field), REVERSED] : [])];
}

/** The handles for resizing a field: e on the right, s at the bottom, and se in the corner. */
export function handlesOf(field) {
  if (field.isFixed) return [];
  if (field.kind === 'text') {
    if (has(field, 'TB')) return ['e', 's'];
    return has(field, 'FB') ? ['e', 'se'] : ['se'];
  }
  if (field.kind === 'symbol') return ['se'];
  if (field.kind === 'barcode') {
    const known = BARCODES[barcodeOf(field).code];
    if (!known) return [];
    if (known.module) return ['se'];
    return propertiesOf(field).some(({ id, get }) => id === 'barHeight' && !get(field)) ? ['e'] : ['e', 's', 'se'];
  }
  if (field.kind === 'box' && boxStyle(field) === 'line') {
    const [width, height] = lengthsOf(field.tokens, 'GB');
    return [width > (height || 1) ? 'e' : 's'];
  }
  if (field.kind === 'circle') return ['se'];
  if (field.kind === 'image') return imageProperties(field).length ? ['e', 's', 'se'] : [];
  return field.kind in SHAPES ? ['e', 's', 'se'] : [];
}

/**
 * Resize a field by dragging a handle by dx and dy dots. drawn is its size at the start, in dots.
 * Returns the new ZPL, or a promise of it for an image.
 */
export function resizeField(zpl, fields, field, handle, { dx, dy, drawn }) {
  if (field.kind === 'image') {
    const [across, down] = stretchOf(field, handle, { dx, dy, drawn });
    if (imageToken(field).code !== 'GF') {
      const old = magnificationOf(field);
      return setMagnification(zpl, field, [Math.round(old[0] * across), Math.round(old[1] * down)]);
    }
    const { width, height } = sizeOfGraphicField(imageToken(field));
    return setImageSize(zpl, field, {
      width: limit(LIMITS, width * across),
      height: limit(LIMITS, height * down),
    });
  }
  const properties = Object.fromEntries(propertiesOf(field).map((property) => [property.id, property]));
  const isTurned = /[RB]/.test(properties.rotation?.get(field) ?? 'N');
  const set = (text, id, value) => properties[id].set(text, field, limit(properties[id], value), { fields });
  const get = (id) => properties[id].get(field);
  const wide = handle.includes('e');
  const high = handle.includes('s');

  if (field.kind === 'text') {
    if (has(field, 'TB')) {
      const [side, by] = handle === 'e' ? ['blockWidth', dx] : ['blockHeight', dy];
      const other = { blockWidth: 'blockHeight', blockHeight: 'blockWidth' }[side];
      return set(zpl, isTurned ? other : side, get(isTurned ? other : side) + by);
    }
    if (handle === 'e') return set(zpl, 'blockWidth', get('blockWidth') + (isTurned ? dy : dx));
    const factor = Math.max((drawn.height + dy) / drawn.height, 0.05);
    const { height, width } = readFont(field);
    return writeFont(zpl, field, {
      height: Math.max(Math.round(height * factor), 8),
      width: width && Math.max(Math.round(width * factor), 8),
    });
  }
  if (field.kind === 'barcode') {
    if (properties.module) return set(zpl, 'module', (get('module') * (drawn.width + dx)) / drawn.width);
    const [along, across, length] = isTurned ? [dy, dx, drawn.height] : [dx, dy, drawn.width];
    const [changesWidth, changesHeight] = isTurned ? [high, wide] : [wide, high];
    const width = limit(properties.moduleWidth, (get('moduleWidth') * (length + along)) / length);
    const drawnHeight = isTurned ? drawn.width : drawn.height;
    // That of one row of a PDF417, which has several
    const height = limit(
      properties.barHeight,
      has(field, 'B7') ? get('barHeight') * (1 + across / drawnHeight) : get('barHeight') + across
    );
    return edit.setBarcodeSize(zpl, field, {
      width: changesWidth && width !== get('moduleWidth') ? width : undefined,
      height: changesHeight ? height : undefined,
    });
  }
  if (field.kind === 'symbol') {
    const factor = (drawn.height + dy) / drawn.height;
    const [height, width] = ['height', 'width'].map((id) => limit({ min: 8 }, get(id) * factor));
    return setLengths(zpl, field, 'GS', { 1: height, 2: width });
  }
  const [code] = SHAPES[field.kind];
  if (field.kind === 'circle')
    return setLengths(zpl, field, code, { 0: limit({ min: 3 }, get('width') + Math.max(dx, dy)) });
  const changes = {};
  if (wide) changes[0] = limit(properties.width, get('width') + dx);
  if (high) changes[1] = limit(properties.height, get('height') + dy);
  if (field.kind === 'box' && boxStyle(field) === 'filled')
    changes[2] = Math.min(changes[0] ?? get('width'), changes[1] ?? get('height'));
  return setLengths(zpl, field, code, changes);
}
