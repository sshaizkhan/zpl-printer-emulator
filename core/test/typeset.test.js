const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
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

test('the commands of a field can come before its position', async () => {
  for (const [before, data] of [
    ['^BY2^BEN,60', '^FD123456789012'], // has its digits drawn here
    ['^B9N,60', '^FD2300000451'],
    ['^B9N,60', '^FD234574'],
    ['^A0N,30^FB200,2,0,C', '^FDone two three'],
  ]) {
    await assertSame(`${before}^FO90,60${data}^FS`, `^FO90,60${before}${data}^FS`);
    await assertSame(`${before}^FO1,1^FT90,160${data}^FS`, `^FT90,160${before}${data}^FS`);
  }
  // ^MU also counts for the position after it
  await assertSame('^BCN,60^MUM^FO5,5^FD12^FS', '^MUM^FO5,5^BCN,7.5^FD12^FS');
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

const DATABAR = '^FD0123456789012';
const MATRIX = '^BXN,5,200^FD1234'; // 50 x 50 dots

test('barcodes and images that are justified to the right end at x', async () => {
  const cases = {
    '^FT300,300,1': '^FT250,300',
    '^FO300,200,1': '^FO250,200',
    '^FWN,1^FT300,300': '^FT250,300,0',
    '^LH40,30^FT260,270,1': '^FT250,300',
    '^FT20,300,1': '^FT0,300', // it stays on the label
  };
  for (const [position, expected] of Object.entries(cases)) {
    await assertSame(`${position}${MATRIX}^FS`, `${expected}${MATRIX}^FS`);
  }
  await assertSame(`^MUM^FT37.5,37.5,1^BXN,0.625,200^FD1234^FS`, `^FT250,300${MATRIX}^FS`);
  const code128 = '^BY2^BCN,60,Y^FD1234^FS'; // 79 modules, the text below does not count
  await assertSame(`^FT400,200,1${code128}`, `^FT242,200${code128}`);
  await assertSame(`^FO400,200,1${code128}`, `^FO242,200${code128}`);
  // A QR Code has free modules at its right side: 3 of 24, and 7 of 32
  await assertSame('^FT400,300,1^BQN,2,5^FDQA,1234^FS', '^FT280,300^BQN,2,5^FDQA,1234^FS');
  const address = '^BQN,2,3^FDQA,https://example.com^FS';
  await assertSame(`^FO400,100,1${address}`, `^FO304,100${address}`);
  const image = '^GFA,8,8,1,FF818181818181FF^FS';
  await assertSame(`^FT300,300,1${image}`, `^FT292,300${image}`);
  await assertSame(`^FO300,300,1${image}`, `^FO292,300${image}`);
  await assertSame(`^FT4,300,1${image}`, `^FT0,300${image}`); // it stays on the label
  await assertSame(`^FO4,300,1${image}`, `^FO0,300${image}`);
});

test('a barcode that is read from outside the label is cut off, and others stay on it', async () => {
  // As measured with Labelary
  for (const [code, height] of [
    ['^BY2^BC#,60,N^FD1234', 60],
    ['^BY2^B1#,N,60,Y^FD1234', 79],
    ['^BY2^BZ#,40,Y^FD12345', 59],
  ]) {
    const field = (turn) => `^FO20,100,1${code.replace('#', turn)}^FS`;
    const long = code.includes('BC') ? 158 : code.includes('B1') ? 154 : 157; // dots
    await assertInk(field('N'), [0, 100, long - 1, null], 0);
    await assertInk(field('R'), [0, 100, 19, 99 + long], 0);
    await assertInk(field('I'), [null, null, 19, 159 - (code.includes('BZ') ? 20 : 0)], 0);
    await assertInk(field('B'), [0, 100, height, 99 + long], 1);
  }
  await assertInk('^FT200,50,1^BY2^BCR,60,N^FD1234^FS', [200, 0, 259, 157], 0);
});

test('text blocks, and texts from top to bottom, are turned and justified like on a printer', async () => {
  const paper = { ...defaults, width: '4', height: '4' };
  // As measured with Labelary
  for (const [zpl, expected] of [
    ['^FT400,400^A0R,40^TBR,200,100^FDTest abc defg^FS', [413, 401, 499, 532]],
    ['^FT400,400,1^A0R,40^TBR,200,100^FDTest abc defg^FS', [413, 266, 499, 397]],
    ['^FT400,400,1^A0I,40^TBI,200,100^FDTest abc defg^FS', [402, 413, 533, 499]],
    ['^FT400,400^A0B,40^TBB,200,100^FDTest abc defg^FS', [300, 267, 386, 398]],
    ['^FT400,400,1^A0N,40^FPV^FDTe^FS', [361, 370, 378, 440]],
    ['^FO400,300,1^A0I,40^FPV^FDTe^FS', [451, 309, 468, 379]],
    ['^FO400,300,1^A0B,40^FB300,3,5^FDTest abc defg hij klmn^FS', [310, 333, 384, 598]],
    ['^FO400,300,1^A0B,40^FB300,3,0,C^FDTest abc defg hij klmn^FS', [320, 324, 389, 589]],
  ]) {
    await assertInk(zpl, expected, 2, paper);
  }
});

test('a turned field that is justified to the right ends at its position', async () => {
  // ^FT goes back along the direction of reading, and ^FO always to the left
  for (const [turn, typeset, origin] of [
    ['R', '^FT300,142', '^FO240,200'],
    ['I', '^FT458,300', '^FO142,200'],
    ['B', '^FT300,458', '^FO240,200'],
  ]) {
    const field = `^BY2^BC${turn},60,N^FD1234^FS`;
    await assertSame(`^FT300,300,1${field}`, `${typeset}${field}`);
    await assertSame(`^FO300,200,1${field}`, `${origin}${field}`);
    await assertSame(`^FW${turn},1^FT300,300^BY2^BC,60,N^FD1234^FS`, `${typeset}${field}`);
  }
  const text = '^A0R,40^FDTest^FS';
  await assertSame(`^FO300,200,1${text}`, `^FO260,200${text}`);
  await assertSame('^CF0,40^FWR,1^FO300,200^FDTest^FS', `^FO260,200${text}`);
  const block = '^A0R,40^FB150,2,10^FDTest abc defg^FS';
  await assertSame(`^FO300,200,1${block}`, `^FO200,200${block}`);
});

test('a text that is justified to the right ends at x', async () => {
  const rightEdge = async (zpl) => {
    const { width, height, data } = PNG.sync.read(await draw(zpl));
    let edge = 0;
    for (let i = 0; i < width * height; i++) if (data[i * 4] < 128) edge = Math.max(edge, i % width);
    return edge;
  };
  for (const text of ['^A0N,40^FDTest', '^A0N,40^FD Test  ', '^ADN,36,20^FDTest', '^A0N,40^SNTest,1', '^CF0,40^FDx']) {
    const [typeset, origin] = [await rightEdge(`^FT300,100,1${text}^FS`), await rightEdge(`^FO300,60,1${text}^FS`)];
    assert.ok(Math.abs(typeset - origin) <= 3, `${text} ends at ${typeset} instead of ${origin}`);
  }
  await assertSame('^FT300,200,1^A0N,40^FB200,2^FDTest abc^FS', '^FT100,200^A0N,40^FB200,2^FDTest abc^FS');
  await assertSame('^FT300,200,1^A0R,40^FB150,2^FDTest abc^FS', '^FT300,50^A0R,40^FB150,2^FDTest abc^FS');
  // The next field goes on with its own position
  const next = '^FO20,300^A0N,30^FDNext^FS';
  assert.ok((await draw(`^LH9,9^FT300,100,1^A0N,40^FD ^FS${next}`)).equals(await draw(`^LH9,9${next}`)));
});

// The first and last dots of what is drawn: left, top, right, bottom
async function inkOf(zpl, paper = settings) {
  const { width, height, data } = PNG.sync.read(await render(`^XA${zpl}^XZ`, paper));
  const ink = [width, height, -1, -1];
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4] >= 128) continue;
    const [x, y] = [i % width, Math.floor(i / width)];
    ink.splice(0, 4, Math.min(ink[0], x), Math.min(ink[1], y), Math.max(ink[2], x), Math.max(ink[3], y));
  }
  return ink;
}

async function assertInk(zpl, expected, tolerance = 3, paper) {
  const ink = await inkOf(zpl, paper);
  const isClose = expected.every((value, i) => value === null || Math.abs(value - ink[i]) <= tolerance);
  assert.ok(isClose, `${zpl} is at ${ink} instead of ${expected}`);
}

test('^FT is the bottom of the short bars of EAN and UPC', async () => {
  for (const [code, long] of Object.entries({
    'E#,60,N^FD123456789012': 13,
    'E#,60,Y^FD123456789012': 13,
    '8#,60,N^FD1234567': 13,
    'U#,60,N^FD12345678901': 13,
    '9#,60,N^FD1230000045': 13,
  })) {
    const [upright, up] = ['N', 'B'].map((turn) => `^BY2^B${code.replace('#', turn)}^FS`);
    await assertSame(`^FT100,200${upright}`, `^FO100,140${upright}`);
    await assertInk(`^FT200,300${up}`, [200 - 60, null, null, null], 0);
    assert.equal((await inkOf('^FT100,200^BY2^B' + code.replace('#', 'N').replace(',Y', ',N') + '^FS'))[3], 199 + long);
  }
  const field = '^BEN,60,N^FD123456789012^FS';
  await assertSame(`^FT300,200,1${field}`, `^FO110,140${field}`);
  await assertSame(`^FWB^FT200,300^BE,60,N^FD123456789012^FS`, `^FT200,300^BEB,60,N^FD123456789012^FS`);
  // The other directions were right
  for (const turn of ['R', 'I']) {
    const turned = `^BE${turn},60,N^FD123456789012^FS`;
    await assertSame(`^FT200,100${turned}`, `^FO${turn === 'R' ? '200,100' : '10,100'}${turned}`);
  }
});

test('a symbol of ^GS fills the corner where reading starts', async () => {
  const symbol = (turn) => `^GS${turn},40,60^FDC^FS`; // 78 x 48 dots
  for (const [zpl, expected] of [
    [`^FO200,200${symbol('N')}`, [200, 200, null, null]],
    [`^FT200,200${symbol('N')}`, [200, 152, null, null]],
    [`^FT200,200,1${symbol('N')}`, [122, 152, null, null]],
    [`^FO200,200,1${symbol('N')}`, [122, 200, null, null]],
    [`^FO200,200${symbol('R')}`, [null, 200, 247, null]],
    [`^FT200,200,1${symbol('R')}`, [null, 122, 247, null]],
    [`^FT200,200${symbol('I')}`, [null, null, 199, 247]],
    [`^FT200,200${symbol('B')}`, [152, null, null, 199]],
    [`^FWB^FT200,200^GS,40,60^FDC^FS`, [152, null, null, 199]],
    [`^MUM^FT25,25^GSN,5,7.5^FDC^FS`, [200, 152, null, null]],
    ['^FT200,200^GSN,40^FDA^FS', [200, 152, null, null]],
  ]) {
    await assertInk(zpl, expected, 0);
  }
  await assert.doesNotReject(draw('^FT200,200^GSN^FDA^FS^FT200,200^GSN,40,40^FD ^FS'));
});

test('an upside down text block starts with its first line at the bottom', async () => {
  const block = (lines) => `^A0I,40^FB150,${lines}^FDTest abc defg^FS`; // two lines of text
  // As measured with Labelary
  await assertInk(`^FO100,100${block('2')}`, [117, 103, 248, 179]);
  await assertInk(`^FO100,100${block('4')}`, [117, 183, 248, 259]);
  await assertInk(`^FO100,100${block('3,-5')}`, [117, 133, 248, 204]);
  await assertInk(`^FO100,100${block('4,10')}`, [117, 213, 248, 299]);
  await assertInk(`^FT300,100${block('4')}`, [167, 173, 298, 249]);
  await assertInk(`^FT200,100,1${block('2')}`, [217, 93, 348, 169]);
  await assertInk('^FO100,100^A0I,40^FB150,3^FDgpq^FS', [192, 183, 247, 212]);
  await assertSame('^FWI^CF0,40^FO100,100^FB150,4^FDTest^FS', '^FO100,100^A0I,40^FB150,4^FDTest^FS');
  await assertSame('^FO100,100^A0I,40^FB150,4^FD ^FS^FO9,9^GB9,9^FS', '^FO9,9^GB9,9^FS');
});

test('turned barcodes are justified by their bars, without the text and the long bars', async () => {
  for (const field of ['^B9R,60^FD1230000045', '^BLR,60^FD12AB', '^BER,60^FD400638133393', '^B8R,60^FD9638507']) {
    await assertSame(`^FO400,20,1^BY3${field}^FS`, `^FO340,20^BY3${field}^FS`);
  }
});

test('centred lines are half a space to the left', async () => {
  const block = (turn, text = 'Hi') => `^A0${turn},60^FB600,2,0,C^FD${text}^FS`;
  const wide = { ...defaults, width: '4', height: '4' };
  // As measured with Labelary
  await assertInk(`^FO30,30${block('N')}`, [299, null, 343, null], 3, wide);
  await assertInk(`^FT30,300${block('N')}`, [299, null, 343, null], 3, wide);
  await assertInk(`^FO30,30${block('R')}`, [null, 299, null, 343], 3, wide);
  await assertInk(`^FO30,30${block('I')}`, [316, null, 360, null], 3, wide);
  await assertInk(`^FO30,30${block('B')}`, [null, 316, null, 360], 3, wide);
  await assertInk('^FO30,30^ADN,36,20^FB600,2,0,C^FDHi^FS', [295, null, 336, null], 3, wide);
  await assertInk(`^FO30,30${block('N', 'One\\&')}`, [287, null, 373, null], 3, wide); // but not before \\&
  await assertInk(`^FO30,30${block('N', 'One\\&Two')}`, [273, 29, 373, 135], 3, wide); // the last line does not end with it
  await assertInk(`^FO0,30${block('N')}`, [269, null, 313, null], 3, wide); // also at the edge of the label
  await assertInk(`^FO700,30,1${block('N')}`, [369, null, 413, null], 3, wide);
});

test('a text from right to left that is justified to the right goes on from its position', async () => {
  // As measured with Labelary
  await assertInk('^FT200,200,1^A0N,40^FPR^FDTest^FS', [171, 170, 235, 200]);
  await assertInk('^FO200,200,1^A0N,40^FPR^FDTest^FS', [171, 200, 235, 230]);
  await assertInk('^FT200,200,1^A0N,40^FPR,10^FDTe^FS', [172, 170, 217, 200]);
  await assertInk('^FT200,200,1^A0N,40^FPR^FDWord^FS', [171, 170, 253, 200]);
  await assertInk('^FO200,200,1^A0R,40^FPR^FDTest^FS', [209, 171, 239, 235]);
  await assertInk('^FT200,200,1^A0I,40^FPR^FDTest^FS', [163, 199, 227, 229]);
  await assertInk('^FO200,200,1^A0I,60^FPR^FDTest^FS', [145, 214, 243, 259]);
  await assertInk('^FO200,200,1^A0B,40^FPR^FDTest^FS', [200, 163, 230, 227]);
  await assertSame('^FT200,200,1^A0N,40^FPR^FH^FD_54est^FS', '^FT200,200,1^A0N,40^FPR^FDTest^FS');
  await assertSame('^FT200,200,1^A0N,40^FPR^FD ^FS^FO9,9^GB9,9^FS', '^FO9,9^GB9,9^FS');
});

test('a recalled graphic that is justified to the right ends at x', async () => {
  const printer = new VirtualPrinter({ ...settings });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  await printer.receive('~DGR:BOX.GRF,8,1,FF818181818181FF^XA^FT300,300,1^XGR:BOX.GRF,2,2^FS^XZ');
  await printer.receive('^XA^FT284,300^XGR:BOX.GRF,2,2^FS^XZ');
  assert.ok(labels[0].image.equals(labels[1].image));
});

test('a field that cannot be measured is still reported', async () => {
  await assert.rejects(draw('^FT300,300,1^BEN,60^FDabc^FS'));
});

// The heights of the rows of a barcode at the top left corner
function rowsOf(png) {
  const { width, height, data } = PNG.sync.read(png);
  const rows = [];
  for (let y = 0; y < height; y++) {
    const dots = Array.from({ length: width }, (_, x) => (data[(y * width + x) * 4] < 128 ? 1 : 0)).join('');
    if (!dots.includes('1')) break;
    if (rows.at(-1)?.dots === dots) rows.at(-1).height++;
    else rows.push({ dots, height: 1 });
  }
  return rows.map((row) => row.height);
}

test('stacked GS1 DataBar has rows of the right height', async () => {
  const expanded = '^FD019001234567890831030017501512123100';
  for (const [field, heights] of Object.entries({
    [`^BRN,3,2,1${DATABAR}`]: [10, 2, 14],
    [`^BRN,3,2,2${DATABAR}`]: [10, 4, 14],
    [`^BRN,3,3${DATABAR}`]: [15, 3, 21],
    [`^BRN,4,2,2${DATABAR}`]: [66, 4, 4, 4, 66],
    [`^BRN,4${DATABAR}`]: [66, 2, 2, 2, 66],
    [`^BRN,6,1,2,,4${expanded}`]: [34, 1, 1, 1, 34, 1, 1, 1, 34],
    [`^BRN,6,1,2,,22${expanded}`]: [34], // all in one row
    [`^BRN,1,2${DATABAR}`]: [66],
  })) {
    assert.deepEqual(rowsOf(await draw(`^FO0,0${field}^FS`)), heights, field);
  }
});

test('stacked GS1 DataBar can be turned, and placed like other barcodes', async () => {
  const boxOf = async (zpl) => {
    const { width, height, data } = PNG.sync.read(await draw(zpl));
    const box = [width, height, 0, 0];
    for (let i = 0; i < width * height; i++) {
      if (data[i * 4] >= 128) continue;
      const [x, y] = [i % width, Math.floor(i / width)];
      box.splice(0, 4, Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y));
    }
    return box;
  };
  // 100 x 28 dots
  for (const [field, box] of Object.entries({
    '^FO50,50^BRN': [50, 50, 149, 77],
    '^FO50,50^BRR': [50, 50, 77, 149],
    '^FO50,50^BR': [50, 50, 77, 149],
    '^FO50,50^BRI': [50, 50, 149, 77],
    '^FO50,50^BRB': [50, 50, 77, 149],
    '^FT250,300^BRN': [250, 272, 349, 299],
    '^FT250,300^BRR': [250, 300, 277, 399],
    '^FT250,300^BRI': [150, 300, 249, 327],
    '^FT250,300^BRB': [222, 200, 249, 299],
    '^FT250,300,1^BRN': [150, 272, 249, 299],
    '^FO250,200,1^BRR': [222, 200, 249, 299],
  })) {
    assert.deepEqual(await boxOf(`${field},3,2,2${DATABAR}^FS`), box, field);
  }
  // Turned twice, it is the same as the printer turning the label
  const pixels = (png) => PNG.sync.read(png);
  const [upright, inverted] = [
    pixels(await draw(`^FO0,0^BRN,4,2${DATABAR}^FS`)),
    pixels(await draw(`^FO306,268^BRI,4,2${DATABAR}^FS`)),
  ];
  const last = upright.data.length - 4;
  for (let i = 0; i <= last; i += 4) assert.equal(upright.data[i], inverted.data[last - i]);
});

test('^FR counts for its field wherever it stands', async () => {
  const field = (commands) => `^FO0,0^GB99,99,99^FS^FO20,20${commands}^FS^FO90,5^GB20,20,20^FS`;
  for (const graphic of ['^GB20,20,20', '^GE40,20,3', '^GC30,3', '^GD40,40,4', '^GFA,8,8,1,FFFFFFFFFFFFFFFF']) {
    await assertSame(field(`${graphic}^FR`), field(`^FR${graphic}`));
    assert.ok(!(await draw(field(graphic))).equals(await draw(field(`${graphic}^FR`))), graphic);
  }
});

const FONT = '^A0N,40';

// Where the ink of a block of 300 x 120 dots at 50,50 is, as [left, top, right, bottom] when its text is upright
async function edgesOf(zpl, turn) {
  const { width, data } = PNG.sync.read(await draw(zpl));
  const box = [Infinity, Infinity, 0, 0];
  for (let i = 0; i < data.length / 4; i++) {
    if (data[i * 4] >= 128) continue;
    const [across, down] = [(i % width) - 50, Math.floor(i / width) - 50];
    const upright = {
      N: [across, down],
      R: [down, 119 - across],
      I: [299 - across, 119 - down],
      B: [299 - down, across],
    };
    const [x, y] = upright[turn];
    box.splice(0, 4, Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y));
  }
  return box;
}

// A block has the lines [x, y, text], from its corner, and also when it is turned
async function assertLines(block, lines, setup = '') {
  const texts = lines.map(([x, y, text]) => `^FO${50 + x},${50 + y}${FONT}^FD${text}^FS`).join('');
  await assertSame(`${setup}^FO50,50${FONT}${block}`, setup + texts);
  const edges = await edgesOf(setup + texts, 'N');
  for (const turn of 'RIB') {
    const zpl = `${setup}^FO50,50^A0${turn},40${block.replace('^TBN', `^TB${turn}`)}`;
    const turned = await edgesOf(zpl, turn);
    assert.ok(
      turned.every((value, i) => Math.abs(value - edges[i]) <= 2),
      `${zpl}: ${turned} is not ${edges}`
    );
  }
}

test('the lines after the first one of a text block are indented', async () => {
  const text = '^FDone two three four five six^FS';
  await assertLines(`^FB300,3,0,L,40${text}`, [
    [0, 0, 'one two three four'],
    [40, 40, 'five six'],
  ]);
  await assertLines('^FB300,3,0,L,40^FDone\\&two^FS', [
    [0, 0, 'one'],
    [40, 40, 'two'],
  ]);
});

test('text blocks keep the spaces inside a line', async () => {
  await assertLines('^FB300,3^FD  Item      1  \\&  b  c^FS', [
    [0, 0, 'Item      1'],
    [0, 40, 'b  c'],
  ]);
  await assertLines('^TBN,300,120^FD  Item   1  \\&b  c^FS', [
    [0, 0, '  Item   1'],
    [0, 50, 'b  c'],
  ]);
  await assertSame(`^FO50,50${FONT}^FB300,3,0,R^FDItem   ^FS`, `^FO50,50${FONT}^FB300,3,0,R^FDItem^FS`);
});

// The box of the black dots
async function boxOf(zpl, paper = defaults) {
  const { width, height, data } = PNG.sync.read(await render(`^XA${zpl}^XZ`, paper));
  const [xs, ys] = [new Set(), new Set()];
  for (let i = 0; i < width * height; i++) {
    if (data[4 * i] >= 128) continue;
    xs.add(i % width);
    ys.add(Math.floor(i / width));
  }
  return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.max(...ys) };
}
const assertClose = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) <= 3, `${message}: ${actual} instead of ${expected}`);

test('lines stay in a text block in all sizes', async () => {
  const text = 'first item  with some long text that wraps around the block a few times';
  for (let size = 10; size <= 32; size++) {
    const { right } = await boxOf(`^FO20,20^A0N,${size}^FB370,9,2,L,12^FD${text}^FS`);
    assert.ok(right < 390 && right > 270, `${size}: ${right}`);
  }
});

// The expected boxes are those of Labelary
test('a text that is about as wide as its ^FB is divided and aligned like on a printer', async () => {
  for (const [field, expected] of [
    // 812.5 dots wide. The space after the line only counts where it fits.
    ['^FO200,74^A0N,190,190^FB812,1,0,C^FDA-14-03', [248, 957]],
    ['^FO200,74^A0N,190,190^FB813,1,0,C^FDA-14-03', [203, 1007]],
    ['^FO200,74^A0N,190,190^FB830,1,0,C^FDA-14-03', [211, 1015]],
    ['^FO200,74^A0N,190,190^FB900,1,0,C^FDA-14-03', [218, 1022]],
    ['^FO200,74^A0N,190,190^FB812,2^FDA-14-03', [203, 912]],
    ['^CF0,190^FO200,74^FB812,2,0,R^FDA-14-03', [293, 1006]],
    // A word that is too long has no space after its parts
    ['^FO500,500^A0N,90,90^FB300,3,0,C^FDSee WAREHOUSE', [514, 781]],
    ['^FO500,500^A0N,90,90^FB300,3,0,R^FDSee WAREHOUSE', [527, 796]],
    // The space where a line is divided counts up to the edge of the block
    ['^FO300,300^A0N,90,90^FB430,3,0,C^FDHello World again', [306, 722]],
    ['^FO300,300^A0N,90,90^FB450,3,0,R^FDHello World again', [306, 744]],
    ['^FO300,300^A0N,90,90^FB470,3,0,R^FDHello World again', [321, 764]],
    ['^CI28^FO300,300^A0N,90,90^FB430,3,0,C^FDHéllo World again', [306, 722]],
    ['^FO300,300^ABN,22,14^FB205,3,0,R^FDHello World again', [300, 501]],
    ['^FO300,300^AGN,60,40^FB540,3,0,R^FDHello World again', [304, 825]],
  ]) {
    const { left, right } = await boxOf(`${field}^FS`, { ...defaults, width: '6', height: '4' });
    assertClose(left, expected[0], `left of ${field}`);
    assertClose(right, expected[1], `right of ${field}`);
  }
});

test('the lines of ^TB are as far apart with an accent, two spaces or a <', async () => {
  const field = (text, font) =>
    `^CI28^FO20,20${font}^TBN,250,400^FD${text} in a block with words enough for some lines^FS`;
  for (const font of ['^A0N,20', '^A0N,30', '^A0N,60,40', '^ADN,36,20']) {
    const { bottom } = await boxOf(field('Text e', font));
    for (const text of ['Text é', 'Text  e', 'Text e<x>'])
      assertClose((await boxOf(field(text, font))).bottom, bottom, `${font} ${text}`);
  }
});

test('a ^FB that reads upwards is at the same place with two spaces', async () => {
  for (const block of ['^FB250,3,4,L', '^FB250,2', '^FB250,3,0,R', '^FB500,1']) {
    const [one, two] = await Promise.all(
      [' ', '  '].map((space) => boxOf(`^FO400,300,1^A0B,30${block}^FDone${space}two three four five six^FS`))
    );
    assertClose(two.left, one.left, block);
    assertClose(two.right, one.right, block);
  }
});

test('\\& is printed in a text without a block', async () => {
  const FIELD = '^FO50,50^A0N,40';
  await assertSame(`${FIELD}^FDa\\&b^FS`, `${FIELD}^FB400^FDa\\\\&b^FS`);
  const { right } = await boxOf('^FO20,20^A0N,30^FDa\\&b^FS');
  assertClose(right, 79, 'as at Labelary');
  const turned = await boxOf('^FT300,300^A0B,30^FDa\\&b^FS');
  assertClose(turned.bottom, 299, 'turned');
  for (const turn of ['N', 'R', 'I', 'B']) {
    const at = async (text) => boxOf(`^FO300,300,1^A0${turn},30^FD${text}^FS`);
    const [plain, own] = await Promise.all(['a\\Xb', 'a\\&b'].map(at));
    if (/[RB]/.test(turn)) assertClose(own.left, plain.left, turn);
    else assertClose(own.right, plain.right, turn);
  }
});

test('^IL is at the ^LH', async () => {
  const form = '~DGR:L.GRF,8,1,FF818181818181FF';
  const read = async (field) => {
    const printer = new VirtualPrinter({ ...settings });
    const images = [];
    printer.on('label', ({ image }) => images.push(image));
    await printer.receive(`${form}^XA${field}^XZ`);
    return images[0];
  };
  const expected = await read('^LH0,0^FO50,50^IMR:L.GRF^FS^FO70,70^GB9,9^FS');
  for (const recall of ['^ILR:L.GRF^FS', '^FO5,5^ILR:L.GRF^FS', '^ILR:L.GRF'])
    assert.ok((await read(`^LH50,50${recall}^FO20,20^GB9,9^FS`)).equals(expected), recall);
});

test('the codes of text blocks', async () => {
  const utf8 = '^CI28'; // others have no backslash
  await assertLines(
    '^FB300,3^FDC:\\\\dir so\\-ft\\&x^FS',
    [
      [0, 0, 'C:\\dir soft'],
      [0, 40, 'x'],
    ],
    utf8
  );
  // A soft hyphen is only printed where it divides a word
  await assertLines('^FB300,3^FDtwo three ex\\-amples^FS', [
    [0, 0, 'two three ex-'],
    [0, 40, 'amples'],
  ]);
  await assertLines('^TBN,300,120^FDa<<>b<c>d<e^FS', [[0, 0, 'a<bd']]);
});

test('accents above the first line of a ^TB are printed, and what is below the block is not', async () => {
  await assertLines(
    '^TBN,300,120^FDÄÖÜ Étage\\&x^FS',
    [
      [0, 0, 'ÄÖÜ Étage'],
      [0, 50, 'x'],
    ],
    '^CI28'
  );
  const cut = `^FO50,50^CI28${FONT}^TBN,300,40^FD`;
  await assertSame(`${cut}É  x\\&É^FS`, `${cut}É  x^FS`);
});

test('a huge text block is drawn in a short time', async () => {
  const words = Array.from({ length: 5000 }, (_, i) => `w${i}  `).join('');
  const start = Date.now();
  for (const block of ['^FB300,9999,0,J,40', '^FB9999,9999,-99', '^TBN,300,9999'])
    await draw(`^FO1,1^A0N,20${block}^FD${words}^FS`);
  assert.ok(Date.now() - start < 10_000);
});

test('a ^FT without coordinates goes on after the last field', async () => {
  const [text, bars] = [`${FONT}^FDName:`, '^BY2^BCN,50,N^FD123']; // the bars are 136 dots wide
  const next = '^GB9,9,9^FS';
  for (const [field, x, y] of [
    [`^FO50,69${text}`, 154, 100],
    [`^FO50,200${bars}`, 186, 250],
    [`^FT50,250${bars}`, 186, 250],
    [`^LH10,5^FO50,200${bars}`, 186, 250],
    [`^FO50,200${bars.replace('50,N', '50,Y')}`, 186, 250], // the text below the bars does not count
    [`^FT186,250,1${bars}`, 50, 250], // to the left of a field that ends at x
    [`^FO150,100${bars.replace('BCN', 'BCR')}`, 150, 236],
    [`^FO150,100${bars.replace('BCN', 'BCI')}`, 150, 100],
    [`^FO150,100${bars.replace('BCN', 'BCB')}`, 200, 100],
    ['^FO50,200^GB40,30', 90, 230],
    ['^FO50,200^GFA,8,8,1,FF818181818181FF', 58, 208],
    ['^FT50,100^A0N,40^FD', 50, 100], // no text
    [`^FT50,100${FONT}^FB200,3^FDone\\&two`, 250, 100],
    [`^FT50,200${FONT}^TBN,200,90^FDone`, 250, 200],
  ])
    await assertSame(`${field}^FS^FT${next}`, `${field}^FS^FT${x},${y}${next}`);
  // Without a field before it, there is nothing to go on after
  await assertSame(`^FT${next}`, `^FT0,0${next}`);
  await assertSame('^MUM^FO5,10^GB5,5,5^FS^FT^GB1,1,1^FS', '^FO40,80^GB40,40,40^FS^FO80,112^GB8,8,8^FS');
});

test('a ^FT with one coordinate has the other one of the last field', async () => {
  const [text, next] = [`^FT50,100${FONT}^FDName:^FS`, '^GB9,9,9^FS'];
  await assertSame(`${text}^FT200${next}`, `${text}^FT200,100${next}`);
  await assertSame(`^FO50,100^GB40,30^FS^FT,200${next}`, `^FO50,100^GB40,30^FS^FT90,200${next}`);
  await assertSame(`${text}^FT200${FONT}^FDx^FS`, `${text}^FT200,100${FONT}^FDx^FS`);
});

test('a field without ^FO is at the label home, also after others', async () => {
  const box = '^GB99,20^FS';
  await assertSame(`^LH28,12^FO35,99${box}${box}`, `^LH28,12^FO35,99${box}^FO0,0${box}`);
  await assertSame(`^LH28,12^FO35,99${box}${FONT}^FDx^FS`, `^LH28,12^FO35,99${box}^FO0,0${FONT}^FDx^FS`);
});

test('^FM places a PDF417, and no other field', async () => {
  for (const code of ['^B7N,3,2,2', '^BFN,3,2']) {
    const field = `${code}^FDabc^FS`;
    await assertSame(`^FM50,60,50,300${field}`, `^FO50,60${field}`);
    await assertSame(`^LH9,9^FO5,5${code}^FM50,60,50,300^FDabc^FS`, `^FO50,60${field}`);
  }
  await assertSame('^FO9,9^FM50,60,50,300^GB9,9,9^FS', '^FO9,9^GB9,9,9^FS');
  await assertSame('^FO9,9^GB9,9,9^FS^FMe,e,50,300^B7N,3^FDabc^FS', '^FO9,9^GB9,9,9^FS');
});

test('\\& in codes of ^FH counts for a centred block too', async () => {
  for (const turn of ['N', 'R', 'I', 'B']) {
    const block = (data) => `^FO90,90^A0${turn},30^FB200,2,0,C${data}^FS`;
    for (const [codes, text] of [
      ['ab ff_5C&', 'ab ff\\&'],
      ['ab ff\\_26', 'ab ff\\&'],
      ['ab_5c_26c d', 'ab\\&c d'],
    ]) {
      await assertSame(block(`^FH^FD${codes}`), block(`^FD${text}`));
    }
    await assertSame(block('^FH#^FDab ff#5C#26'), block('^FDab ff\\&'));
  }
});

test('a text block prints although ^CF names no font', async () => {
  for (const name of '*([+)\\') {
    for (const align of ['C', 'J']) {
      const block = `^CF${name},30^FO50,50^FB300,2,0,${align}^FDHello  you^FS`;
      await assert.doesNotReject(draw(block), block);
    }
  }
});
