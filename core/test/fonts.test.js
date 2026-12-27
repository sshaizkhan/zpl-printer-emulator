const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { defaults, render } = require('..');
const { limitFonts } = require('../fonts');

const settings = { ...defaults, width: '4', height: '3' };
const draw = (zpl) => render(`^XA${zpl}^XZ`, settings);

async function assertSame(zpl, expected) {
  assert.ok((await draw(zpl)).equals(await draw(expected)), `${zpl} is not drawn as ${expected}`);
}

async function assertEdges(zpl, left, right) {
  const { width, height, data } = PNG.sync.read(await draw(zpl));
  const columns = new Set();
  for (let i = 0; i < width * height; i++) if (data[i * 4] < 128) columns.add(i % width);
  const edges = [Math.min(...columns), Math.max(...columns)];
  assert.ok(Math.abs(edges[0] - left) <= 3 && Math.abs(edges[1] - right) <= 3, `${zpl}: ${edges}`);
}

test('bitmap fonts grow up to 10 times their size', async () => {
  for (const [large, largest] of Object.entries({
    '^AAN,117,65': '^AAN,90,50',
    '^AAN,100': '^AAN,90,50',
    '^ACN,36,900': '^ACN,36,100',
    '^AGR,900,80': '^AGR,600,80',
    '^CFA,100,60': '^CFA,90,50',
    '^MUM^AAN,20,5^MUD': '^AAN,90,40',
  })) {
    await assertSame(`^FO30,30${large}^FDHi^FS`, `^FO30,30${largest}^FDHi^FS`);
  }
  assert.equal(limitFonts('^XA^A0N,900,900^FDx^FS^XZ', 8), '^XA^A0N,900,900^FDx^FS^XZ');
});

test('font D is the same as font C, and font B as wide as on a printer', async () => {
  await assertSame(
    '^FO30,30^ADN,36,20^FDHi^FS^CFD,18^FO30,90^FDHi^FS',
    '^FO30,30^ACN,36,20^FDHi^FS^CFC,18^FO30,90^FDHi^FS'
  );
  // As measured with Labelary
  await assertEdges('^FO30,30^ABN,11,7^FDHIH^FS', 30, 54);
  await assertEdges('^FO30,30^ABN,22,14^FDHIH^FS', 30, 79);
  await assertEdges('^FO30,30^ABN,44,21^FDHIH^FS', 30, 104);
});

test('only a font from a file that is not stored has a largest size', () => {
  const zpl = '^XA^A@N,100,60,E:FONT.TTF^FDx^FS^XZ';
  assert.equal(limitFonts(zpl, 8), '^XA^A@N,90,50,E:FONT.TTF^FDx^FS^XZ');
  assert.equal(limitFonts(`~DYE:FONT,A,T,1,,00${zpl}`, 8), `~DYE:FONT,A,T,1,,00${zpl}`);
  const renamed = '^XA^CWD,E:FONT.TTF^ADN,900,900^FDx^FS^XZ';
  assert.equal(limitFonts(renamed, 8), renamed);
});
