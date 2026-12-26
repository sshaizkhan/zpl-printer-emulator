const { test } = require('node:test');
const assert = require('node:assert/strict');
const { VirtualPrinter, defaults, fields, render } = require('..');

const settings = { ...defaults, width: '2', height: '2' };
const draw = (zpl) => render(`^XA${zpl}^XZ`, settings);

async function assertSame(zpl, expected) {
  assert.ok((await draw(zpl)).equals(await draw(expected)), `${zpl} is not drawn as ${expected}`);
}

test('^FT is the bottom left corner of a graphic', async () => {
  for (const [graphic, height] of Object.entries({
    '^GB100,60,4': 60,
    '^GB100,0,10': 10, // a line is as high as it is thick
    '^GB0,60,10': 60,
    '^GB,,20': 20,
    '^GB100': 1,
    '^GB100,60,4,B,8': 60,
    '^GC80,4': 80,
    '^GD100,60,4,B,L': 60,
    '^GE100,60,4': 60,
    '^FR^GB100,60,4': 60,
    '^FX ~ comment^GB100,\r\n60,4': 60,
    '^GFA,8,8,1,FFFFFFFFFFFFFFFF': 8,
  })) {
    await assertSame(`^FT50,200${graphic}^FS`, `^FO50,${200 - height}${graphic}^FS`);
  }
  await assertSame('^ft50,200^gb100,60,4', '^FO50,140^GB100,60,4^FS'); // the last ^FS is missing
});

test('only the graphic of the same field moves', async () => {
  const text = '^A0N,30^FDText^FS';
  await assertSame(`^FT50,99${text}^FO50,200^GB99,60,4^FS`, `^FO50,200^GB99,60,4^FS^FT50,99${text}`);
  await assertSame(`^FT50,200^GB99,60,4^FS^FT50,99${text}`, `^FO50,140^GB99,60,4^FS^FT50,99${text}`);
  await assertSame('^FT50,200^GB99,60,4^FT50,300^GB99,60,4^FS', '^FO50,140^GB99,60,4^FS^FO50,240^GB99,60,4^FS');
});

test('^FT follows ^LH, ^LT, ^MU and the justification', async () => {
  const box = '^GB100,60,4^FS';
  await assertSame(`^LH20,30^LT15^FT50,200${box}^FO0,0${box}`, `^LT15^FO70,170${box}^FO20,30${box}`);
  await assertSame(`^MUM^LH5,5^FT10,20^GB10,5.5,0.5^FS^FO1,1^GB2,2^FS`, '^FO120,156^GB80,44,4^FS^FO48,48^GB16,16^FS');
  await assertSame(`^FT200,200,1${box}`, `^FO100,140${box}`);
  await assertSame(`^FO200,200,1${box}`, `^FO100,200${box}`);
  await assertSame(`^FWR,1^FT200,200${box}^FT200,300,0${box}`, `^FO100,140${box}^FO200,240${box}`);
  // It stays on the label, also when only ^LH makes that possible
  await assertSame(`^FT50,40,1${box}`, `^FO0,0${box}`);
  await assertSame(`^LH20,30^FT10,20${box}^FO0,0${box}`, `^FO30,0${box}^FO20,30${box}`);
});

test('a graphic that was placed with ^FT keeps its position in the ZPL', async () => {
  const printer = new VirtualPrinter({ ...settings });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  await printer.receive('^XA^DFR:T.ZPL^FS^FT50,200^GB100,60,4^FS^FT50,300^FN1^FS^XZ^XA^XFR:T.ZPL^FS^FN1^FDx^FS^XZ');
  assert.match(labels[0].zpl, /\^FT50,200\^GB/);
  assert.deepEqual(fields(labels[0].zpl), [{ type: 'text', data: 'x', x: 50, y: 300 }]);
  assert.ok(labels[0].image.equals(await draw('^FO50,140^GB100,60,4^FS^FT50,300^FDx^FS')));

  const zpl = '^XA^FT9,406^GB99,60,4^FS^FT9,410^GB99,60,4^FS^XZ';
  const [problem, ...others] = await printer.check(zpl);
  assert.equal(others.length, 0);
  assert.match(problem.message, /Cut off: 4 dots at the bottom/);
  assert.equal(zpl.slice(problem.start, problem.end), '^FT9,410^GB99,60,4');
});
