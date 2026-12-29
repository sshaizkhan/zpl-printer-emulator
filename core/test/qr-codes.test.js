// A | in the data of ^BQ, which Labelize leaves out in automatic mode
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { VirtualPrinter, defaults, readLabel } = require('..');

test('a QR code keeps every | of its data', async () => {
  const printer = new VirtualPrinter({ ...defaults });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  for (const [field, expected] of Object.entries({
    '^BQN,2,4^FDQA,WIFI:S:My|Net;;': 'WIFI:S:My|Net;;',
    '^BQN,2,4,H^FDA,|a||b|': '|a||b|',
    '^BQN,2,4^FDqa,|': '|',
    '^BQN,2,4^FVLA,a|b ': 'a|b ',
    '^BQN,2,4^FDMA,é|\r\nb': 'é|b', // a printer leaves out line breaks in ZPL
    '^FH^BQN,2,4^FDQA,a_7Cb_0D_0A_C3_A9': 'a|b\r\né',
    '^FH#^BQN,2,4^FD#51A,a#7cb_7C': 'a|b_7C',
    '^BQN,2,4^FDHM,B0003a|b': 'a|b',
    '^BQN,2,4^FDHM,N0123': '0123',
    '^BQN,2,4^FDD03048F,QA,abc|def': 'abc|def', // one of several codes that belong together
    '^BQN,2,4^FDD03048F,LM,N0123456789,A12AABB,B0006qr|ode': '012345678912AABBqr|ode',
    '^FN1^FDa|b^FS^FO50,300^FE#^BQN,2,4^FDQA,#1#|c': 'a|b|c',
  })) {
    labels.length = 0;
    await printer.receive(`^XA^CI28^FO50,50${field}^FS^XZ`);
    const [{ image, renderError, fields }] = labels;
    assert.equal(renderError, undefined);
    assert.deepEqual(
      (await readLabel(image, [])).barcodes.map(({ data }) => data),
      [expected],
      field
    );
    assert.equal(fields.at(-1).data, expected, field);
  }
});
