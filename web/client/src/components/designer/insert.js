/** The elements that can be added to a label. zpl gets the size of the label, mm() that turns mm into dots, and the next number for ^FN. */
import {
  Barcode,
  CalendarClock,
  CaseSensitive,
  Circle,
  Copyright,
  Egg,
  Hash,
  Image,
  Minus,
  QrCode,
  SeparatorVertical,
  Slash,
  Square,
  TextCursorInput,
  TextSelect,
  Type,
  WrapText,
} from 'lucide-react';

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
  { id: 'image', label: 'Image', icon: Image, asks: true }, // for a file
];

export const MORE_ELEMENTS = [
  {
    id: 'serial',
    label: 'Counter',
    icon: Hash,
    title: 'A number that counts up with each label',
    zpl: ({ mm }) => `^A0N,${mm(TEXT_MM)}^SN0001,1,Y^FS`,
  },
  {
    id: 'clock',
    label: 'Date, time',
    icon: CalendarClock,
    title: 'When the label is printed, from the clock of the printer',
    zpl: ({ mm }) => `^A0N,${mm(TEXT_MM)}^FC%^FD%Y-%m-%d %H:%M^FS`,
  },
  {
    id: 'slot',
    label: 'Format field',
    icon: TextCursorInput,
    title: 'A text that is filled in when the printer prints a stored format',
    zpl: ({ mm, slot }) => `^A0N,${mm(TEXT_MM)}^FN${slot}^FS`,
    needsFormat: true,
  },
  {
    id: 'symbol',
    label: 'Symbol',
    icon: Copyright,
    title: '\u00AE, \u00A9, \u2122 and the marks of UL and CSA',
    zpl: ({ mm }) => `^GSN,${mm(8)},${mm(8)}^FDB^FS`,
  },
  {
    id: 'area',
    label: 'Text area',
    icon: TextSelect,
    title: 'A text box with a height, which hides what does not fit',
    zpl: ({ mm, width }) =>
      `^A0N,${mm(3.5)}^TBN,${Math.min(mm(40), Math.round(width * 0.8))},${mm(9)}^FDText that is hidden where it does not fit^FS`,
  },
  {
    id: 'vertical',
    label: 'Upright line',
    icon: SeparatorVertical,
    zpl: ({ mm, height }) => `^GB${mm(0.4)},${Math.min(mm(25), Math.round(height * 0.6))},${mm(0.4)}^FS`,
  },
  { id: 'diagonal', label: 'Diagonal', icon: Slash, zpl: ({ mm }) => `^GD${mm(15)},${mm(10)},${mm(0.4)},B,R^FS` },
  { id: 'ellipse', label: 'Ellipse', icon: Egg, zpl: ({ mm }) => `^GE${mm(20)},${mm(10)},${mm(0.4)}^FS` },
  { id: 'font', label: 'Own font', icon: CaseSensitive, title: 'Text in a font of yours', asks: true },
];

export const findElement = (id) => [...ELEMENTS, ...MORE_ELEMENTS].find((element) => element.id === id);

/** Where to put a new element: below the others if there is room, and else a little further than the last one. */
export function freePosition(boxes, { width, height }, mm) {
  const margin = Math.min(mm(4), Math.round(width * 0.08));
  const bottom = Math.max(0, ...boxes.map((box) => box.y + box.height));
  if (bottom + mm(8) < height) return { x: margin, y: bottom ? bottom + mm(2) : margin };
  const step = (boxes.length % 8) * mm(2);
  return { x: Math.min(margin + step, width - mm(4)), y: Math.min(margin + step, Math.max(height - mm(4), 0)) };
}
