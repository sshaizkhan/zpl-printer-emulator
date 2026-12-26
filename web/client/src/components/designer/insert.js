/** The elements that can be added to a label. zpl gets the size of the label, and mm() that turns mm into dots. */
import { Barcode, Circle, Image, Minus, QrCode, Square, Type, WrapText } from 'lucide-react';

const TEXT_MM = 5;

export const ELEMENTS = [
  { id: 'text', label: 'Text', icon: Type, zpl: ({ mm }) => `^A0N,${mm(TEXT_MM)}^FDText^FS` },
  {
    id: 'block',
    label: 'Text box',
    icon: WrapText,
    zpl: ({ mm, width }) =>
      `^A0N,${mm(3.5)}^FB${Math.min(mm(40), Math.round(width * 0.8))},3,0,L^FDText that continues on the next line^FS`,
  },
  { id: 'barcode', label: 'Barcode', icon: Barcode, zpl: ({ mm }) => `^BY${mm(0.25)}^BCN,${mm(10)},Y,N^FD12345678^FS` },
  {
    id: 'qr',
    label: 'QR code',
    icon: QrCode,
    zpl: ({ mm }) => `^BQN,2,${Math.min(mm(0.6), 10)}^FDMA,https://example.com^FS`,
  },
  { id: 'box', label: 'Box', icon: Square, zpl: ({ mm }) => `^GB${mm(25)},${mm(12)},${mm(0.4)}^FS` },
  {
    id: 'line',
    label: 'Line',
    icon: Minus,
    zpl: ({ mm, width }) => `^GB${Math.round(width * 0.8)},${mm(0.4)},${mm(0.4)}^FS`,
  },
  { id: 'circle', label: 'Circle', icon: Circle, zpl: ({ mm }) => `^GC${mm(12)},${mm(0.4)}^FS` },
  { id: 'image', label: 'Image', icon: Image }, // asks for a file
];

/** Where to put a new element: below the others if there is room, and else a little further than the last one. */
export function freePosition(boxes, { width, height }, mm) {
  const margin = Math.min(mm(4), Math.round(width * 0.08));
  const bottom = Math.max(0, ...boxes.map((box) => box.y + box.height));
  if (bottom + mm(8) < height) return { x: margin, y: bottom ? bottom + mm(2) : margin };
  const step = (boxes.length % 8) * mm(2);
  return { x: Math.min(margin + step, width - mm(4)), y: Math.min(margin + step, Math.max(height - mm(4), 0)) };
}
