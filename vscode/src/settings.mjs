/** The label size and the density, as in the settings of the extension: { width, height, unit, density, sizeFromZpl } */
const UNITS = { in: '1', cm: '2', mm: '3' };
export const DENSITIES = [6, 8, 12, 24];

const isSize = (value) => Number.isFinite(value) && value > 0 && value <= 10_000;

/** What of other sizes is valid, on top of a size. */
export function withSize(size, other) {
  const { width, height, unit, density, sizeFromZpl } = other ?? {};
  return {
    width: isSize(width) ? width : size.width,
    height: isSize(height) ? height : size.height,
    unit: Object.hasOwn(UNITS, unit) ? unit : size.unit,
    density: DENSITIES.includes(density) ? density : size.density,
    sizeFromZpl: typeof sizeFromZpl === 'boolean' ? sizeFromZpl : size.sizeFromZpl,
  };
}

/** The same as settings of the printer in core. */
export const toPrinter = ({ width, height, unit, density, sizeFromZpl }) => ({
  width: String(width),
  height: String(height),
  unit: UNITS[unit],
  density: String(density),
  sizeFromZpl,
});
