/**
 * Label designer: templates and the ZPL they become. The web and desktop user interfaces share it.
 *
 * An element is { id, type, x, y, props }. Positions and sizes are in mm from the top left corner.
 */

const MM_PER_UNIT = { 1: 25.4, 2: 10, 3: 1, 4: 25.4 / 96 };
const UNIT_LABELS = { 1: 'in', 2: 'cm', 3: 'mm', 4: 'px' };
const ORIENTATION_CODES = { Normal: 'N', Rotated90: 'R', Rotated180: 'I', Rotated270: 'B' };

const DEFAULT_PROPS = {
  text: {
    content: 'Text',
    fontFamily: '0',
    fontSize: [3.75, 3.75], // width, height
    orientation: 'Normal',
    variableNames: [],
    defaultVariableValues: [],
  },
  box: {
    size: [20, 0.25],
    thickness: 0.25,
    color: 'Black',
  },
  barcode: {
    content: 'BARCODE',
    barcodeType: 'Code128',
    size: [0.25, 15],
    orientation: 'Normal',
    widthRatio: 0.25,
    magnificationFactor: 10,
    showHumanReadableText: false,
    showTextAboveBarcode: false,
    checkDigit: false,
    barcodeMode: 'NoMode',
    errorCorrectionLevel: 'H',
    qrCodeModel: 2,
    maskValue: 7,
    variableNames: [],
    defaultVariableValues: [],
  },
};

let lastId = 0;

/** Create an element. Properties that are not given, or unknown, get their default value. */
export function createElement(type, { x = 5, y = 5, ...given } = {}) {
  const props = Object.fromEntries(
    Object.entries(DEFAULT_PROPS[type]).map(([name, value]) => [name, structuredClone(given[name] ?? value)])
  );
  return { id: `el-${++lastId}`, type, x, y, props };
}

/** The label size of a printer in mm. */
export function labelSizeMm({ width, height, unit }) {
  const toMm = (value) => Math.round(value * (MM_PER_UNIT[unit] ?? MM_PER_UNIT[1]) * 100) / 100;
  return { width: toMm(parseFloat(width) || 4), height: toMm(parseFloat(height) || 6) };
}

/** The label size as text, e.g. "4 x 6 in (101.6 x 152.4 mm)". */
export function describeLabelSize(settings) {
  const { width, height } = labelSizeMm(settings);
  const unit = UNIT_LABELS[settings.unit] ?? UNIT_LABELS[1];
  return `${settings.width || 4} x ${settings.height || 6} ${unit} (${width.toFixed(1)} x ${height.toFixed(1)} mm)`;
}

/** The content with each %s replaced by its default value, or by the name of its variable. */
export function resolveContent({ content, variableNames, defaultVariableValues }) {
  if (!variableNames.length) return content;
  let i = -1;
  return content.replace(/%s/g, () => {
    i++;
    return defaultVariableValues[i] || (variableNames[i] ? `{${variableNames[i]}}` : '%s');
  });
}

// The command of a barcode whose parameters are orientation, height, text line and text above
const linear = (command, last = '') => ({
  command: ({ orientation, height, text, above }) => `^${command}${orientation},${height},${text},${above}${last}`,
});

// B and C start in that subset, which is a code in the data. A (automatic), U (UCC) and D (UCC/EAN) are ^BC modes.
const CODE128_STARTS = { ModeB: '>:', ModeC: '>;' };
const CODE128_MODES = { ModeA: 'A', ModeU: 'U', ModeD: 'D' };

// ZPL takes the start and stop characters of Codabar as parameters, not as data
const splitCodabar = (content) => {
  const [, start, data, stop] = /^([A-D])(.*)([A-D])$/i.exec(content) || [null, 'A', content, 'A'];
  return { start: start.toUpperCase(), data, stop: stop.toUpperCase() };
};

// command builds the ZPL command, and data what follows ^FD (default: the content).
// Two-dimensional barcodes set their module size in the command instead of with ^BY.
const BARCODES = {
  Code128: {
    command: ({ orientation, height, text, above, props }) =>
      `^BC${orientation},${height},${text},${above},N,${CODE128_MODES[props.barcodeMode] || 'N'}`,
    data: (content, props) => (CODE128_STARTS[props.barcodeMode] || '') + content,
  },
  Code39: {
    command: ({ orientation, height, text, above, props }) =>
      `^B3${orientation},${props.checkDigit ? 'Y' : 'N'},${height},${text},${above}`,
  },
  Code93: linear('BA'),
  EAN13: linear('BE'),
  EAN8: linear('B8'),
  UPCA: linear('BU'),
  UPCE: linear('B9'),
  Interleaved2of5: linear('B2'),
  QRCode: {
    twoDimensional: true,
    command: ({ orientation, props }) =>
      `^BQ${orientation},${props.qrCodeModel || 2},${props.magnificationFactor || 10}`,
    data: (content, { errorCorrectionLevel }) =>
      `${ERROR_CORRECTION_LEVELS.includes(errorCorrectionLevel) ? errorCorrectionLevel : 'H'}A,${content}`,
  },
  DataMatrix: {
    twoDimensional: true,
    command: ({ orientation, props }) => `^BX${orientation},${props.magnificationFactor || 10},200`, // ECC 200
  },
  PDF417: {
    command: ({ orientation, height }) => `^B7${orientation},${height},0,0,0,N`,
  },
  Codabar: {
    command: ({ orientation, height, text, above, content }) => {
      const { start, stop } = splitCodabar(content);
      return `^BK${orientation},N,${height},${text},${above},${start},${stop}`;
    },
    data: (content) => splitCodabar(content).data,
  },
  MSI: {
    command: ({ orientation, height, text, above }) => `^BM${orientation},B,${height},${text},${above}`,
  },
  Postnet: linear('BZ', ',0'),
  Planet: linear('BZ', ',1'),
  USPS4CB: linear('BZ', ',3'),
};

export const FONTS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', 'A'];
export const ORIENTATIONS = Object.keys(ORIENTATION_CODES);
export const BARCODE_TYPES = Object.keys(BARCODES);
export const BARCODE_MODES = ['NoMode', 'ModeA', 'ModeB', 'ModeC', 'ModeU', 'ModeD'];
export const ERROR_CORRECTION_LEVELS = ['L', 'M', 'Q', 'H'];

export const isTwoDimensional = (barcodeType) => !!BARCODES[barcodeType]?.twoDimensional;

const FIELDS = {
  text({ props }, { dots, orientation }) {
    const [width, height] = props.fontSize.map(dots);
    return `^A${props.fontFamily}${orientation},${height},${width}^FD${resolveContent(props)}`;
  },

  box({ props }, { dots }) {
    const [width, height] = props.size.map(dots);
    return `^GB${width},${height},${Math.max(1, dots(props.thickness))},${props.color === 'White' ? 'W' : 'B'}`;
  },

  barcode({ props }, { dots, orientation }) {
    const { command, data, twoDimensional } = BARCODES[props.barcodeType] || BARCODES.Code128;
    const content = resolveContent(props);
    const moduleWidth = twoDimensional ? '' : `^BY${Math.max(1, dots(props.widthRatio))}`;
    const barcode = command({
      orientation,
      height: dots(props.size[1]),
      text: props.showHumanReadableText ? 'Y' : 'N',
      above: props.showTextAboveBarcode ? 'Y' : 'N',
      content,
      props,
    });
    return `${moduleWidth}${barcode}^FD${data ? data(content, props) : content}`;
  },
};

/** The ZPL that prints the elements on a printer with these settings. */
export function generateZpl(elements, settings) {
  const dotsPerMm = parseInt(settings.density, 10) || 8;
  const dots = (mm) => Math.round(mm * dotsPerMm);
  const label = labelSizeMm(settings);
  return [
    '^XA',
    `^PW${dots(label.width)}`,
    `^LL${dots(label.height)}`,
    ...elements.map((element) => {
      const orientation = ORIENTATION_CODES[element.props.orientation] || 'N';
      return `^FO${dots(element.x)},${dots(element.y)}${FIELDS[element.type](element, { dots, orientation })}^FS`;
    }),
    '^XZ',
  ].join('\n');
}

/** The template as an object that can be stored as JSON. */
export function exportTemplate(templateName, elements) {
  const templateElements = elements.map(({ type, x, y, props }) => {
    const { variableNames, defaultVariableValues, ...rest } = structuredClone(props);
    if (variableNames?.length) rest.variableNames = variableNames;
    if (defaultVariableValues?.length) rest.defaultVariableValues = defaultVariableValues;
    return { position: [x, y], templateElementType: type, [type]: rest };
  });
  return { zplTemplates: [{ templateName: templateName || 'untitled', templateElements }] };
}

/** Read the JSON of exportTemplate(), or of a single template. Returns { templateName, elements }. */
export function importTemplate(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch (err) {
    throw new Error(`Invalid JSON: ${err.message}`);
  }
  const template = data?.zplTemplates?.[0] ?? data;
  if (!Array.isArray(template?.templateElements)) {
    throw new Error('No template found. Expected "zplTemplates" or "templateElements".');
  }
  const elements = template.templateElements
    .filter(({ templateElementType: type }) => Object.hasOwn(DEFAULT_PROPS, type))
    .map(({ templateElementType: type, position: [x, y] = [], ...rest }) =>
      createElement(type, { x, y, ...rest[type] })
    );
  return { templateName: template.templateName || '', elements };
}
