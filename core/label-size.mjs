/** The label size of a printer, for the web app. */
import { inchesToDots, labelSize } from './units.js';

const UNIT_LABELS = { 1: 'in', 2: 'cm', 3: 'mm', 4: 'px' };

const inInches = ({ width, height, unit }) => labelSize({ width: width || 4, height: height || 6, unit });

/** The label size as text, e.g. "4 x 6 in (101.6 x 152.4 mm)". */
export function describeLabelSize(settings) {
  const { width, height } = inInches(settings);
  const unit = UNIT_LABELS[settings.unit] ?? UNIT_LABELS[1];
  const mm = (inches) => (inches * 25.4).toFixed(1);
  return `${settings.width || 4} x ${settings.height || 6} ${unit} (${mm(width)} x ${mm(height)} mm)`;
}

/** The label size of a printer in dots. */
export function labelSizeDots(settings) {
  const { width, height } = inInches(settings);
  const density = parseFloat(settings.density) || 8;
  return { width: inchesToDots(width, density), height: inchesToDots(height, density) };
}
