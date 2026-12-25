/**
 * How the label designer draws elements on its canvas, and what dragging does to them.
 * Styles are objects with the names of CSSStyleDeclaration, for React as well as for plain DOM.
 */
import { isTwoDimensional, labelSizeMm, resolveContent } from './template.mjs';

export const GRID_MM = 5;
export const RESIZE_HANDLES = ['se', 'e', 's'];

const MIN_BOX_MM = 0.25;
const round = (value, step) => Math.round(value / step) * step;
const thousandth = (value) => Math.round(value * 1000) / 1000;

/** The size of the canvas, and the number of pixels per mm that makes the label fit. */
export function canvasLayout(settings, { maxWidth, maxHeight }) {
  const label = labelSizeMm(settings);
  const scale = Math.min(maxWidth / label.width, maxHeight / label.height);
  return {
    label,
    scale,
    style: { width: `${Math.round(label.width * scale)}px`, height: `${Math.round(label.height * scale)}px` },
  };
}

/**
 * The new version of an element that is dragged by dx and dy mm. handle is null to move it,
 * or the resize handle of a box: 'e', 's' or 'se'.
 */
export function dragElement(element, handle, { dx, dy, label, snapToGrid }) {
  const place = (value, min, max) =>
    thousandth(Math.min(max, Math.max(min, snapToGrid ? round(value, GRID_MM) : value)));
  if (!handle) {
    return { ...element, x: place(element.x + dx, 0, label.width - 1), y: place(element.y + dy, 0, label.height - 1) };
  }
  const [width, height] = element.props.size;
  const size = [
    handle.includes('e') ? place(width + dx, MIN_BOX_MM, Infinity) : width,
    handle.includes('s') ? place(height + dy, MIN_BOX_MM, Infinity) : height,
  ];
  return { ...element, props: { ...element.props, size } };
}

// ZPL font 0 is proportional, the others are fixed-width bitmaps.
// widthRatio: the width of a character, divided by its height
const PROPORTIONAL = { fontFamily: 'Helvetica, Arial, sans-serif', widthRatio: 0.55 };
const FIXED_WIDTH = { fontFamily: '"Courier New", Courier, monospace', widthRatio: 0.6 };

const ROTATIONS = {
  Rotated90: { transform: 'rotate(90deg)', transformOrigin: 'top left' },
  Rotated180: { transform: 'rotate(180deg)', transformOrigin: 'center center' },
  Rotated270: { transform: 'rotate(270deg)', transformOrigin: 'top left' },
};

function textStyle({ fontFamily, fontSize: [width, height], orientation }, px) {
  const font = fontFamily === '0' ? PROPORTIONAL : FIXED_WIDTH;
  const rotation = ROTATIONS[orientation] || { transform: '', transformOrigin: 'top left' };
  // Equal width and height mean the natural proportions of the font
  const stretch = width > 0 && height > 0 && Math.abs(width - height) > 0.01 ? width / height / font.widthRatio : 1;
  const transform = [Math.abs(stretch - 1) > 0.02 && `scaleX(${stretch.toFixed(3)})`, rotation.transform];
  return {
    fontSize: `${Math.max(8, px(height))}px`,
    fontFamily: font.fontFamily,
    transform: transform.filter(Boolean).join(' '),
    transformOrigin: rotation.transformOrigin,
  };
}

function boxStyle({ size: [width, height], thickness, color }, px) {
  const paint = color === 'White' ? '#fff' : '#000';
  const solid = width <= thickness || height <= thickness;
  return {
    width: `${Math.max(2, px(width))}px`,
    height: `${Math.max(2, px(height))}px`,
    backgroundColor: solid ? paint : 'transparent',
    border: solid ? 'none' : `${Math.max(1, px(thickness))}px solid ${paint}`,
  };
}

// The real size of a barcode is only known once it is rendered, so this is an estimate
function barcodeStyle({ barcodeType, content, size, widthRatio, magnificationFactor }, px) {
  const side = magnificationFactor * 3;
  const [width, height] = isTwoDimensional(barcodeType)
    ? [side, side]
    : [Math.max((content.length || 6) * widthRatio * magnificationFactor * 0.5, 15), size[1] || 15];
  return { width: `${Math.max(20, px(width))}px`, height: `${Math.max(10, px(height))}px` };
}

const STYLES = { text: textStyle, box: boxStyle, barcode: barcodeStyle };

/** The class, style and text of an element. A barcode is a pattern with the name of its type. */
export function drawElement({ type, x, y, props }, scale) {
  const px = (mm) => Math.round(mm * scale * 100) / 100;
  const matrix = type === 'barcode' && isTwoDimensional(props.barcodeType);
  return {
    className: `designer-el designer-el-${type}${matrix ? ' designer-el-matrix' : ''}`,
    style: { left: `${px(x)}px`, top: `${px(y)}px`, ...STYLES[type](props, px) },
    text: { text: resolveContent, barcode: () => props.barcodeType, box: () => '' }[type](props),
  };
}
