/** The fields of the designer's properties form, for both user interfaces. */
import { BARCODE_MODES, BARCODE_TYPES, ERROR_CORRECTION_LEVELS, FONTS, ORIENTATIONS } from './template.mjs';

const POSITION = [
  { label: 'X (mm)', name: 'x', kind: 'number' },
  { label: 'Y (mm)', name: 'y', kind: 'number' },
];
const CONTENT = { label: 'Content', name: 'content', kind: 'text', wide: true };
const ORIENTATION = { label: 'Orientation', name: 'orientation', kind: 'select', options: ORIENTATIONS, wide: true };
const VARIABLES = [
  { label: 'Variable names (comma-separated)', name: 'variableNames', kind: 'list', wide: true },
  { label: 'Default values (comma-separated)', name: 'defaultVariableValues', kind: 'list', wide: true },
];

/**
 * kind: text, number, list (comma-separated text), select or checkbox.
 * index: the field is one item of an array. wide: it takes the whole row, not half.
 */
export const PROPERTIES = {
  text: [
    ...POSITION,
    CONTENT,
    { label: 'Font', name: 'fontFamily', kind: 'select', options: FONTS, wide: true },
    { label: 'Font width (mm)', name: 'fontSize', index: 0, kind: 'number', min: 0.01 },
    { label: 'Font height (mm)', name: 'fontSize', index: 1, kind: 'number', min: 0.01 },
    ORIENTATION,
    ...VARIABLES,
  ],
  box: [
    ...POSITION,
    { label: 'Width (mm)', name: 'size', index: 0, kind: 'number', min: 0.01 },
    { label: 'Height (mm)', name: 'size', index: 1, kind: 'number', min: 0.01 },
    { label: 'Thickness (mm)', name: 'thickness', kind: 'number', min: 0.01 },
    { label: 'Color', name: 'color', kind: 'select', options: ['Black', 'White'] },
  ],
  barcode: [
    ...POSITION,
    CONTENT,
    { label: 'Type', name: 'barcodeType', kind: 'select', options: BARCODE_TYPES, wide: true },
    { label: 'Width (mm)', name: 'size', index: 0, kind: 'number', min: 0.01 },
    { label: 'Height (mm)', name: 'size', index: 1, kind: 'number', min: 0.01 },
    ORIENTATION,
    { label: 'Bar width (mm)', name: 'widthRatio', kind: 'number', min: 0.01 },
    { label: 'Magnification', name: 'magnificationFactor', kind: 'number', min: 1, max: 10, step: 1 },
    { label: 'Human readable', name: 'showHumanReadableText', kind: 'checkbox', wide: true },
    { label: 'Text above', name: 'showTextAboveBarcode', kind: 'checkbox', wide: true },
    { label: 'Check digit', name: 'checkDigit', kind: 'checkbox', wide: true },
    { label: 'Mode', name: 'barcodeMode', kind: 'select', options: BARCODE_MODES },
    { label: 'Error correction', name: 'errorCorrectionLevel', kind: 'select', options: ERROR_CORRECTION_LEVELS },
    { label: 'QR model', name: 'qrCodeModel', kind: 'number', min: 1, max: 2, step: 1 },
    { label: 'Mask', name: 'maskValue', kind: 'number', min: 0, max: 7, step: 1 },
    ...VARIABLES,
  ],
};

const isPosition = ({ name }) => name === 'x' || name === 'y';

/** The value to show in a field. */
export function readProperty(element, field) {
  const value = isPosition(field) ? element[field.name] : element.props[field.name];
  if (field.kind === 'list') return value.join(', ');
  return field.index === undefined ? value : value[field.index];
}

/** The element with a new value from a field. A number that is not valid changes nothing. */
export function writeProperty(element, field, input) {
  let value = input;
  if (field.kind === 'list')
    value = input
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  if (field.kind === 'number') {
    value = Number(input);
    if (input === '' || Number.isNaN(value)) return element;
    value = Math.min(field.max ?? Infinity, Math.max(field.min ?? 0, value));
  }
  if (isPosition(field)) return { ...element, [field.name]: value };
  if (field.index !== undefined) value = element.props[field.name].map((old, i) => (i === field.index ? value : old));
  return { ...element, props: { ...element.props, [field.name]: value } };
}
