import { toDots } from './units';

const INCH = 25.4;

/**
 * Labels to start with. Sizes are in mm, and zpl gets a function that turns the dots of a printer with 8 dots
 * per mm into those of this one.
 */
export const TEMPLATES = [
  {
    id: 'shipping',
    label: 'Shipping label',
    width: 4 * INCH,
    height: 6 * INCH,
    values: {
      sender: 'Harbour Trading',
      name: 'Alex Morgan',
      street: '48 Mill Lane',
      city: 'Bristol BS1 6QH',
      country: 'United Kingdom',
      order: '10482',
      tracking: '340123450000010016',
    },
    zpl: (d) => `^FO${d(40)},${d(40)}^A0N,${d(40)}^FD{{sender}}^FS
^FO${d(40)},${d(100)}^GB${d(732)},${d(4)},${d(4)}^FS
^FO${d(40)},${d(130)}^A0N,${d(24)}^FDSHIP TO^FS
^FO${d(40)},${d(170)}^A0N,${d(56)}^FD{{name}}^FS
^FO${d(40)},${d(246)}^A0N,${d(44)}^FD{{street}}^FS
^FO${d(40)},${d(306)}^A0N,${d(60)}^FD{{city}}^FS
^FO${d(40)},${d(386)}^A0N,${d(44)}^FD{{country}}^FS
^FO${d(40)},${d(460)}^GB${d(732)},${d(4)},${d(4)}^FS
^FO${d(40)},${d(496)}^A0N,${d(24)}^FDORDER^FS
^FO${d(40)},${d(532)}^A0N,${d(56)}^FD{{order}}^FS
^FO${d(560)},${d(490)}^BQN,2,${d(6)}^FDMA,https://example.com/{{tracking}}^FS
^FO${d(40)},${d(760)}^GB${d(732)},${d(4)},${d(4)}^FS
^FO${d(94)},${d(810)}^BY${Math.min(d(4), 10)}^BCN,${d(260)},Y,N,N,D^FD(00){{tracking}}^FS`,
  },
  {
    id: 'price',
    label: 'Price label',
    width: 60,
    height: 40,
    values: { product: 'Olive oil', details: 'Extra virgin, 500 ml', price: '8.95', ean: '401234567890' },
    zpl: (d) => `^FO${d(20)},${d(20)}^A0N,${d(44)}^FD{{product}}^FS
^FO${d(20)},${d(72)}^A0N,${d(24)}^FD{{details}}^FS
^FO${d(240)},${d(128)}^A0N,${d(76)}^FB${d(220)},1,0,R^FD€{{price}}^FS
^FO${d(44)},${d(122)}^BY${d(2)}^BEN,${d(130)},Y,N^FD{{ean}}^FS
^FO${d(290)},${d(226)}^A0N,${d(24)}^FB${d(170)},1,0,R^FDper bottle^FS`,
  },
  {
    id: 'asset',
    label: 'Asset tag',
    width: 50,
    height: 25,
    values: { company: 'Northwind', id: 'IT-004217', item: 'Laptop' },
    zpl: (d) => `^FO${d(8)},${d(8)}^GB${d(384)},${d(44)},${d(44)}^FS
^FO${d(20)},${d(16)}^A0N,${d(30)}^FR^FD{{company}}^FS
^FO${d(20)},${d(66)}^BXN,${d(8)},200^FD{{id}}^FS
^FO${d(150)},${d(70)}^A0N,${d(24)}^FD{{item}}^FS
^FO${d(150)},${d(106)}^A0N,${d(46)}^FD{{id}}^FS`,
  },
  { id: 'empty', label: 'Empty label', values: {}, zpl: () => '' },
];

export const SIZES = [
  ['4 x 6 in', 4 * INCH, 6 * INCH],
  ['4 x 4 in', 4 * INCH, 4 * INCH],
  ['4 x 2 in', 4 * INCH, 2 * INCH],
  ['100 x 50 mm', 100, 50],
  ['60 x 40 mm', 60, 40],
  ['50 x 25 mm', 50, 25],
  ['25 x 12 mm', 25, 12],
];

export const sizeInDots = (width, height, density) => ({
  width: toDots(width, 'mm', density),
  height: toDots(height, 'mm', density),
});

/** A design from a template, for a printer. size is { width, height } in dots, for the empty label. */
export function fromTemplate({ id, label, width, height, values, zpl }, density, size) {
  const scale = density / 8;
  const paper = width ? sizeInDots(width, height, density) : size;
  const fields = zpl((dots) => Math.round(dots * scale));
  return {
    name: id === 'empty' ? '' : label,
    values,
    isStart: true,
    zpl: `^XA\n^CI28\n^PW${paper.width}\n^LL${paper.height}\n${fields}${fields && '\n'}^XZ\n`,
  };
}
