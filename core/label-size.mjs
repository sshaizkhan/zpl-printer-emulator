/** The label size of a printer, for the web app. */
const MM_PER_UNIT = { 1: 25.4, 2: 10, 3: 1, 4: 25.4 / 96 };
const DPI = { 6: 152, 8: 203, 12: 300, 24: 600 }; // like core/render.js
const UNIT_LABELS = { 1: 'in', 2: 'cm', 3: 'mm', 4: 'px' };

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

/** The dots per inch of a printer with about this many dots per mm. */
export const dotsPerInch = (density) => DPI[density] ?? density * 25.4;

/** The label size of a printer in dots. */
export function labelSizeDots(settings) {
  const { width, height } = labelSizeMm(settings);
  const density = parseFloat(settings.density) || 8;
  const toDots = (mm) => Math.floor((mm / 25.4) * dotsPerInch(density) + 0.05); // paper has no parts of dots
  return { width: toDots(width), height: toDots(height) };
}
