import { draw } from '../../api';

/** The dots of what the printer draws for one field, in one color. */
export function paint(canvas, { width, height, bits }, isLight) {
  Object.assign(canvas, { width, height });
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  const pixels = new Uint32Array(image.data.buffer);
  const bytes = atob(bits);
  const row = Math.ceil(width / 8);
  const color = isLight ? 0xffffffff : 0xff000000;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((bytes.charCodeAt(y * row + (x >> 3)) >> (7 - (x & 7))) & 1) pixels[y * width + x] = color;
    }
  }
  context.putImageData(image, 0, 0);
}

/**
 * The label that ZPL prints, as a PNG file that is turned like the view. Resolves to a Blob. size is { width, height } in
 * dots, and rotation is in quarters.
 */
export async function drawLabel(printerId, zpl, { width, height }, rotation) {
  const [piece] = await draw(printerId, [zpl], { width, height });
  if (piece?.error) throw new Error(piece.error);
  const isTurned = rotation % 2 === 1;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, isTurned ? { width: height, height: width } : { width, height });
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (piece) {
    const printed = document.createElement('canvas');
    paint(printed, piece, false);
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate((rotation * Math.PI) / 2);
    context.imageSmoothingEnabled = false;
    context.drawImage(printed, piece.x - width / 2, piece.y - height / 2);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The label is too large'))), 'image/png');
  });
}
