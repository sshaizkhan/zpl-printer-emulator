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

/** The whole label as a PNG file, turned like the view. Resolves to a Blob. */
export async function drawLabel(items, { width, height }, rotation) {
  const isTurned = rotation % 2 === 1;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, isTurned ? { width: height, height: width } : { width, height });
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((rotation * Math.PI) / 2);
  context.translate(-width / 2, -height / 2);
  context.imageSmoothingEnabled = false;
  for (const { piece, field, box } of items) {
    if (!piece) continue;
    const part = document.createElement('canvas');
    paint(part, piece, field.isWhite || field.isReversed);
    context.globalCompositeOperation = field.isReversed ? 'difference' : 'source-over';
    context.drawImage(part, box.x, box.y);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The label is too large'))), 'image/png');
  });
}
