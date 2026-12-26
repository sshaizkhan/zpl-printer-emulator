/** What can be set for each kind of field, and what dragging its handles does. */
import { BARCODES } from './barcodes.mjs';
import * as edit from './edit.mjs';
import { barcodeOf, boxStyle, parametersOf } from './parse.mjs';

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

const all = (field) => [...field.before, ...field.tokens];
const number = (value, fallback) => {
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const has = (field, code) => field.tokens.some((token) => token.code === code);

// The rotation that counts without one in the command
const defaultRotation = (field) => parametersOf(all(field), 'FW')[0]?.[0]?.toUpperCase() || 'N';

/** The font of a text: that of ^A, and else that of ^CF. */
function readFont(field) {
  const [first = '', height, width] = parametersOf(field.tokens, 'A');
  const [name, defaultHeight, defaultWidth] = parametersOf(all(field), 'CF');
  const own = has(field, 'A');
  return {
    font: (own && first[0]?.toUpperCase()) || name?.toUpperCase() || 'A',
    rotation: first[1]?.toUpperCase() || defaultRotation(field),
    height: number(own ? height : defaultHeight, number(defaultHeight, 9)),
    width: number(own ? width : defaultWidth, 0),
  };
}

function writeFont(zpl, field, changes) {
  const { font, rotation, height, width } = { ...readFont(field), ...changes };
  return edit.setParameters(zpl, field, 'A', { 0: font + rotation, 1: height, 2: width || '' });
}

const fontProperty = (name, options) => ({
  ...options,
  get: (field) => readFont(field)[name],
  set: (zpl, field, value) => writeFont(zpl, field, { [name]: value }),
});

// A parameter of a command
const parameter = (code, index, { fallback, ...options }) => ({
  ...options,
  get: (field) => {
    const value = parametersOf(field.tokens, code)[index];
    return options.type === 'select' ? value?.toUpperCase() || fallback : number(value, fallback);
  },
  set: (zpl, field, value) => edit.setParameters(zpl, field, code, { [index]: value }),
});

const POSITION = ['x', 'y'].map((axis) => ({
  id: axis,
  label: axis.toUpperCase(),
  type: 'length',
  min: 0,
  get: (field) => field[axis],
  set: (zpl, field, value) => edit.moveFields(zpl, [{ field, dx: 0, dy: 0, [`d${axis}`]: value - field[axis] }]),
}));

const CONTENT = {
  id: 'content',
  label: 'Text',
  type: 'content',
  get: edit.readContent,
  set: edit.writeContent,
};

const REVERSED = {
  id: 'reversed',
  label: 'White on black areas',
  type: 'toggle',
  get: (field) => has(field, 'FR'),
  set: (zpl, field, value) => (value ? edit.addCommand(zpl, field, '^FR') : edit.removeCommand(zpl, field, 'FR')),
};

const TEXT = [
  CONTENT,
  fontProperty('font', { id: 'font', label: 'Font', type: 'select', options: FONTS, wide: true }),
  fontProperty('height', { id: 'fontHeight', label: 'Height', type: 'length', min: 1 }),
  fontProperty('width', { id: 'fontWidth', label: 'Width', type: 'length', min: 0, empty: 'Auto' }),
  fontProperty('rotation', { id: 'rotation', label: 'Rotation', type: 'buttons', options: ROTATIONS }),
  {
    id: 'block',
    label: 'Wrap in a text box',
    type: 'toggle',
    get: (field) => has(field, 'FB'),
    set: (zpl, field, value, { width = 200 } = {}) =>
      value
        ? edit.addCommand(zpl, field, `^FB${Math.max(Math.round(width), 20)},2,0,L`)
        : edit.removeCommand(zpl, field, 'FB'),
  },
];
const BLOCK = [
  parameter('FB', 0, { id: 'blockWidth', label: 'Box width', type: 'length', min: 1, fallback: 0 }),
  parameter('FB', 1, { id: 'lines', label: 'Lines', type: 'number', min: 1, max: 9999, fallback: 1 }),
  parameter('FB', 3, { id: 'align', label: 'Align', type: 'buttons', options: ALIGNMENTS }),
];
// Like a select, but shown as buttons
BLOCK[2].get = (field) => parametersOf(field.tokens, 'FB')[3]?.toUpperCase() || 'L';

const moduleWidth = (field) => number(parametersOf(all(field), 'BY')[0], 2);

// The height of the bars, which can come from ^BY
function barHeight(field) {
  const { code } = barcodeOf(field);
  return number(parametersOf(field.tokens, code)[BARCODES[code].height], number(parametersOf(all(field), 'BY')[2], 10));
}

function barcodeProperties(field) {
  const { code, parameters } = barcodeOf(field);
  const known = BARCODES[code];
  const options = Object.entries(BARCODES).map(([value, { label }]) => [value, label]);
  const flag = (index, fallback) => ({
    type: 'toggle',
    get: () => (parametersOf(field.tokens, code)[index]?.toUpperCase() || fallback) === 'Y',
    set: (zpl, of, value) => edit.setParameters(zpl, of, code, { [index]: value ? 'Y' : 'N' }),
  });
  return [
    { ...CONTENT, label: 'Data' },
    {
      id: 'type',
      label: 'Type',
      type: 'select',
      wide: true,
      options: known ? options : [[code, `Other (^${code})`], ...options],
      get: () => code,
      set: edit.changeBarcode,
    },
    known?.height && {
      id: 'barHeight',
      label: known.text ? 'Bar height' : 'Row height',
      type: 'length',
      min: 1,
      get: barHeight,
      set: (zpl, of, value) => edit.setParameters(zpl, of, code, { [known.height]: value }),
    },
    known?.height && {
      id: 'moduleWidth',
      label: 'Thinnest bar (dots)',
      type: 'number',
      min: 1,
      max: 10,
      get: moduleWidth,
      set: (zpl, of, value, { fields }) => edit.setBarcodeSize(zpl, fields, of, { width: value }),
    },
    known?.module && {
      ...parameter(code, known.module, { fallback: 1 }),
      id: 'module',
      label: 'Square (dots)',
      type: 'number',
      min: 1,
      max: known.max,
    },
    code === 'BQ' && {
      id: 'correction',
      label: 'Error correction',
      type: 'select',
      options: [
        ['L', '7%'],
        ['M', '15%'],
        ['Q', '25%'],
        ['H', '30%'],
      ],
      get: () => /^([HQML])[AM],/i.exec(parametersOf(field.tokens, 'FD').join(','))?.[1].toUpperCase() ?? 'Q',
      set: (zpl, of, value) => {
        const data = of.tokens.findLast((token) => token.code === 'FD');
        return data
          ? edit.replaceCommand(zpl, data, data.text.replace(/^(\^FD)(?:[HQML]?([AM]),)?/i, `$1${value}A,`))
          : zpl;
      },
    },
    {
      id: 'rotation',
      label: 'Rotation',
      type: 'buttons',
      options: ROTATIONS,
      get: () =>
        parameters
          .trim()[0]
          ?.toUpperCase()
          .replace(/[^NRIB]/, '') || defaultRotation(field),
      set: (zpl, of, value) => edit.setParameters(zpl, of, code, { 0: value }),
    },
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

/**
 * The properties of a field. Each is { id, label, type, get, set }, with options, min and max where they apply:
 * - type: content, length (in dots), number, select, buttons or toggle
 * - get(field) returns the value
 * - set(zpl, field, value, { fields, width }) returns the new ZPL. width is that of the drawn field.
 */
export function propertiesOf(field) {
  if (field.kind === 'text') return [...POSITION, ...TEXT, ...(has(field, 'FB') ? BLOCK : []), REVERSED];
  if (field.kind === 'barcode') return [...POSITION, ...barcodeProperties(field)];
  if (field.kind in SHAPES) return [...POSITION, ...SHAPES[field.kind][1], REVERSED];
  return [...POSITION, ...(field.kind === 'image' ? [REVERSED] : [])];
}

/** The handles for resizing a field: e on the right, s at the bottom, and se in the corner. */
export function handlesOf(field) {
  if (field.kind === 'text') return has(field, 'FB') ? ['e', 'se'] : ['se'];
  if (field.kind === 'barcode') {
    const known = BARCODES[barcodeOf(field).code];
    if (!known) return [];
    return known.module ? ['se'] : ['e', 's', 'se'];
  }
  if (field.kind === 'box' && boxStyle(field) === 'line') {
    const [width, height] = parametersOf(field.tokens, 'GB').map(Number);
    return [width > (height || 1) ? 'e' : 's'];
  }
  if (field.kind === 'circle') return ['se'];
  return field.kind in SHAPES ? ['e', 's', 'se'] : [];
}

/**
 * Resize a field by dragging a handle by dx and dy dots. drawn is its size at the start, in dots.
 * Returns the new ZPL.
 */
export function resizeField(zpl, fields, field, handle, { dx, dy, drawn }) {
  const properties = Object.fromEntries(propertiesOf(field).map((property) => [property.id, property]));
  const isTurned = /[RB]/.test(properties.rotation?.get(field) ?? 'N');
  const limit = ({ min = 1, max = Infinity }, value) => Math.min(max, Math.max(min, Math.round(value)));
  const set = (text, id, value) => properties[id].set(text, field, limit(properties[id], value), { fields });
  const get = (id) => properties[id].get(field);
  const wide = handle.includes('e');
  const high = handle.includes('s');

  if (field.kind === 'text') {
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
    const height = limit(properties.barHeight, get('barHeight') + across);
    return edit.setBarcodeSize(zpl, fields, field, {
      width: changesWidth && width !== get('moduleWidth') ? width : undefined,
      height: changesHeight ? height : undefined,
    });
  }
  const [code] = SHAPES[field.kind];
  if (field.kind === 'circle')
    return edit.setParameters(zpl, field, code, { 0: limit({ min: 3 }, get('width') + Math.max(dx, dy)) });
  const changes = {};
  if (wide) changes[0] = limit(properties.width, get('width') + dx);
  if (high) changes[1] = limit(properties.height, get('height') + dy);
  if (field.kind === 'box' && boxStyle(field) === 'filled')
    changes[2] = Math.min(changes[0] ?? get('width'), changes[1] ?? get('height'));
  return edit.setParameters(zpl, field, code, changes);
}
