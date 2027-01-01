/**
 * Whole labels to try the tools with. The MCP server has them as zpl://examples/{id}. fixtures/tools.json has the same
 * ZPL with what is found and printed for it.
 */
export const SAMPLES = [
  {
    id: 'shipping-broken',
    description: 'A shipping label whose barcode is cut off at the right edge',
    zpl: [
      '^XA^CI28',
      '^FO40,40^A0N,44,44^FDNorthwind Test Goods^FS',
      '^FO40,110^GB732,4,4^FS',
      '^FO40,140^A0N,32,32^FDOrder TEST-10482^FS',
      '^FO40,190^A0N,32,32^FDCafé box, 2 of 3^FS',
      '^FO560,280^BY3^BCN,120,Y,N,N^FD0012345678^FS',
      '^XZ',
      '',
    ].join('\n'),
  },
  {
    id: 'shipping-fixed',
    description: 'The same label with the barcode at a place where it can be read',
    zpl: [
      '^XA^CI28',
      '^FO40,40^A0N,44,44^FDNorthwind Test Goods^FS',
      '^FO40,110^GB732,4,4^FS',
      '^FO40,140^A0N,32,32^FDOrder TEST-10482^FS',
      '^FO40,190^A0N,32,32^FDCafé box, 2 of 3^FS',
      '^FO120,280^BY3^BCN,120,Y,N,N^FD0012345678^FS',
      '^XZ',
      '',
    ].join('\n'),
  },
  {
    id: 'stored-format',
    description: 'A format that is stored, and a label that recalls it',
    zpl: '^XA^DFE:SHIP.ZPL^FS^FO40,40^A0N,40,40^FN1^FS^XZ\n^XA^XFE:SHIP.ZPL^FS^FN1^FDTEST-10482^FS^XZ\n',
  },
  {
    id: 'several-labels',
    description: 'Two labels in one job, with copies and serial numbers',
    zpl: [
      '^XA^FO40,40^A0N,40,40^FDFirst^FS^PQ3^XZ',
      '^XA^PW406^XZ',
      '^XA^FO40,40^A0N,40,40^SN008,1,Y^FS^PQ2^XZ',
      '',
    ].join('\n'),
  },
];
