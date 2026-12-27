const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { defaults, render } = require('..');

const settings = { ...defaults, width: '4', height: '4' };
const draw = async (zpl) => PNG.sync.read(await render(`^XA${zpl}^XZ`, settings));

const isBlack = ({ width, height, data }, x, y) => x < width && y < height && data[(y * width + x) * 4] < 128;

// The first and last dots of what is drawn: left, top, right, bottom
function inkOf(image, [fromX, fromY, toX, toY] = [0, 0, image.width, image.height]) {
  const ink = [image.width, image.height, -1, -1];
  for (let y = fromY; y < toY; y++) {
    for (let x = fromX; x < toX; x++) {
      if (!isBlack(image, x, y)) continue;
      ink.splice(0, 4, Math.min(ink[0], x), Math.min(ink[1], y), Math.max(ink[2], x), Math.max(ink[3], y));
    }
  }
  return ink;
}

async function assertInk(zpl, expected, area) {
  const ink = inkOf(await draw(zpl), area);
  assert.ok(
    expected.every((value, i) => Math.abs(value - ink[i]) <= 2),
    `${zpl} is at ${ink} instead of ${expected}`
  );
}

// The black parts of a row of dots, each as [start, width]
function barsOf(image, y) {
  const bars = [];
  for (let x = 0; x < image.width; x++) {
    if (!isBlack(image, x, y)) continue;
    if (x && isBlack(image, x - 1, y)) bars.at(-1)[1]++;
    else bars.push([x, 1]);
  }
  return bars;
}

const BELOW = [0, 161, 812, 300]; // the bars are from 100 to 159
const ABOVE = [0, 0, 812, 100];

// All positions are as measured with Labelary
test('the text of Codabar, Code 11 and Code 93 has the start and stop characters', async () => {
  await assertInk('^FO300,300^BY2^BKN,N,60,Y^FD123456^FS', [300, 300, 497, 379]);
  await assertInk('^FO20,100^BY3^B1N,Y,60,Y^FD0^FS', [39, 166, 102, 186], BELOW);
  await assertInk('^FO20,100^BY3^BAN,60,Y,N,N^FD0^FS', [65, 166, 109, 187], BELOW);

  await assertInk('^FO20,100^BY1^BAN,60,Y,N,N^FD0^FS', [35, 166, 49, 172], BELOW);

  const widthOf = async (zpl) => {
    const [left, , right] = inkOf(await draw(`^FO20,100^BY3${zpl}^FS`), BELOW);
    return right - left;
  };
  const letter = (await widthOf('^BCN,60,Y^FD12345')) - (await widthOf('^BCN,60,Y^FD1234'));
  const assertLetters = async (zpl, more, than) => {
    const difference = (await widthOf(zpl)) - (await widthOf(than));
    assert.ok(Math.abs(difference - more * letter) <= 6, `${zpl}: ${difference} dots more`);
  };
  await assertLetters('^BKN,N,60,Y,N,C,D^FD1234', 2, '^BCN,60,Y^FD1234');
  await assertLetters('^B1N,N,60,Y^FD1234', 1, '^B1N,Y,60,Y^FD1234'); // two check digits, or one
  await assertLetters('^BAN,60,Y,N,Y^FD1234', 2, '^BAN,60,Y,N,N^FD1234');
});

test('a barcode with a text can be turned, and placed with ^FT', async () => {
  for (const [field, below, above] of [
    ['^FO300,300^BY2^BKN', [300, 300, 497, 379], [300, 274, 497, 359]],
    ['^FO300,300^BY2^BKR', [280, 300, 359, 497], [300, 300, 385, 497]],
    ['^FO300,300^BY2^BKI', [300, 280, 497, 359], [300, 300, 497, 385]],
    ['^FO300,300^BY2^BKB', [300, 300, 379, 497], [274, 300, 359, 497]],
    ['^FT300,300^BY2^BKN', [300, 240, 497, 319], [300, 214, 497, 299]],
    ['^FT300,300^BY2^BKR', [280, 300, 359, 497], [300, 300, 385, 497]],
    ['^FT300,300^BY2^BKI', [102, 280, 299, 359], [102, 300, 299, 385]],
    ['^FT300,300^BY2^BKB', [240, 102, 319, 299], [214, 102, 299, 299]],
  ]) {
    await assertInk(`${field},N,60,Y,N^FD123456^FS`, below);
    await assertInk(`${field},N,60,Y,Y^FD123456^FS`, above);
  }
  await assertInk('^FT9,12^BY2^B1I,N,60,Y^FD123^FS', [0, 12, 8, 71], [0, 12, 812, 812]); // it is cut off at the left
  await assertInk('^FO9,20^BY2^BKN,N,60,Y,Y^FD123456^FS', [9, 0, 206, 79]); // the text is cut off at the top
});

test('the first and the last digit of UPC-A have long bars', async () => {
  const image = await draw('^FO100,100^BY3^BUN,60,N^FD03600029145^FS');
  // 95 modules: two bars at the edge, two of a digit, two in the middle, and the same again
  assert.deepEqual(
    barsOf(image, 165).map(([start]) => (start - 100) / 3),
    [0, 2, 6, 9, 46, 48, 85, 88, 92, 94]
  );
  await assertInk('^FO300,300^BY3^BUN,60,Y,N^FD03600029145^FS', [266, 300, 604, 386]);
  await assertInk('^FT300,300^BY3^BUR,60,Y,N^FD03600029145^FS', [273, 266, 359, 604]);
  await assertInk('^FO300,300^BY3^BUB,60,Y,Y^FD03600029145^FS', [265, 300, 372, 584]);
});

test('the digits below small EAN-13, EAN-8 and UPC-A barcodes are as wide as those above', async () => {
  // Where each digit starts, in dots from the first bar. An 8 is 5 dots wide, or 10.
  for (const [field, module, width, starts] of [
    ['^BEN,40,Y^FD888888888888', 1, 5, [-11, 5, 12, 18, 25, 31, 38, 51, 58, 64, 71, 77, 84]],
    ['^BEN,40,Y^FD888888888888', 2, 10, [-22, 10, 23, 36, 50, 63, 76, 102, 115, 128, 142, 155, 168]],
    ['^B8N,40,Y^FD8888888', 1, 5, [5, 11, 18, 24, 37, 43, 50]],
    ['^B8N,40,Y^FD8888888', 2, 10, [10, 23, 35, 48, 74, 87, 99]],
    ['^BUN,40,Y^FD88888888888', 1, 5, [-11, 12, 19, 25, 32, 38, 51, 58, 64, 71, 77]],
    ['^BUN,40,Y^FD88888888888', 2, 10, [-22, 24, 37, 50, 63, 76, 102, 115, 128, 141, 154]],
  ]) {
    const image = await draw(`^FO100,100^BY${module}${field}^FS`);
    const height = module === 1 ? 7 : 14;
    for (const start of starts) {
      const left = 100 + start;
      const found = inkOf(image, [left - 1, 143, left + width + 1, 170]);
      const expected = [left, 144, left + width - 1, 143 + height];
      assert.ok(
        expected.every((value, i) => Math.abs(value - found[i]) <= 1),
        `${field} with ^BY${module}: ${found} instead of ${expected}`
      );
    }
  }
});

test('a small barcode with digits can be turned, and placed with ^FT', async () => {
  const data = { E: '978020137962', U: '03600029145', 8: '1234567' };
  for (const [zpl, expected] of [
    ['^FO300,300^BY2^BEN,50', [278, 300, 489, 367]],
    ['^FO300,300^BY2^BER,50', [282, 278, 349, 489]],
    ['^FO300,300^BY2^BEI,50', [300, 282, 511, 349]],
    ['^FT300,300^BY2^BEB,50', [250, 110, 317, 321]],
    ['^FT300,300^BY1^BEN,50', [289, 250, 394, 312]],
    ['^FT300,300^BY2^BUN,50', [278, 250, 502, 317]],
    ['^FT300,300^BY2^BUR,50', [282, 278, 349, 502]],
    ['^FO300,300,1^BY2^BUI,50', [97, 282, 321, 349]],
    ['^FO300,300^BY1^B8B,50', [300, 300, 362, 366]],
    ['^FT300,300^BY2^B8I,50', [166, 282, 299, 349]],
  ]) {
    await assertInk(`${zpl}^FD${data[/\^B([EU8])/.exec(zpl)[1]]}^FS`, expected);
  }
});

test('the digits above a UPC extension are close to the bars', async () => {
  for (const [module, expected] of [
    [2, [117, 82, 173, 95]],
    [3, [122, 76, 213, 96]],
    [5, [169, 76, 260, 96]],
    [8, [189, 51, 376, 94]],
  ]) {
    await assertInk(`^FO100,100^BY${module}^BSN,60,Y^FD88888^FS`, expected, ABOVE);
  }
  await assertInk('^FO100,100^BY3^BSN,60^FD88^FS', [111, 76, 143, 96], ABOVE);
  await assertInk('^FO20,100^BY3^BSN,60,Y,N^FD88^FS', [33, 166, 63, 186], BELOW);
});

test('the bars of postal barcodes are two and a half modules apart, rounded down', async () => {
  for (const [module, distance] of Object.entries({ 1: 2, 2: 5, 3: 7, 4: 10, 5: 12 })) {
    for (const [field, count] of [
      ['^BZN,60,N^FD12345', 32],
      ['^BZN,60,N,N,1^FD12345678901', 62],
      ['^B5N,60,N^FD12345678901', 62],
      ['^BZN,60,N,N,3^FD01234567094987654321', 65],
    ]) {
      const bars = barsOf(await draw(`^FO9,100^BY${module}${field}^FS`), field.includes(',3^') ? 130 : 159);
      assert.equal(bars.length, count);
      bars.forEach((bar, i) => assert.deepEqual(bar, [9 + i * distance, Number(module)]));
    }
  }
  await assertInk('^FO30,60^BY3^BZN,60,Y,Y,0^FD12345^FS', [30, 25, 249, 119]);
});

test('the number of an Intelligent Mail barcode is small and starts at the first bar', async () => {
  const field = '^BZN,60,Y,N,3^FD01234567094987654321^FS';
  await assertInk(`^FO20,100^BY2${field}`, [21, 165, 185, 172], BELOW);
  await assertInk(`^FO20,100^BY4${field}`, [21, 165, 361, 172], BELOW);
  await assertInk(`^FO20,100^BY2${field.replace(',N,', ',Y,')}`, [21, 81, 185, 88], ABOVE);
  await assertInk('^FO30,60^BY2^BZN,60,Y,N,3^FD01234967094987654321^FS', [30, 60, 351, 132]);
});

test('Plessey has the ratio of ^BY', async () => {
  await assertInk('^FO30,60^BY3^BPN,N,60,Y^FD12^FS', [30, 60, 329, 146]);
  await assertInk('^FO30,60^BY3^BPN,N,60^FD12^FS', [30, 60, 329, 146]); // it has a text without the parameter
  await assertInk('^FO30,60^BY2,2.5^BPN,N,60,Y^FD12345^FS', [30, 60, 288, 139]);
  await assertInk('^BY3,2.3^FO30,60^BPN,N,60,Y,Y^FD12AF^FS', [30, 25, 326, 119]);
  const bars = barsOf(await draw('^FO0,100^BY2,2^BPN,N,60,N^FD1^FS'), 110);
  assert.deepEqual(bars.map(([, width]) => width).slice(-5), [6, 2, 2, 4, 4]);
});

test('fields without a text or with data that cannot be printed do not fail otherwise', async () => {
  await assert.doesNotReject(draw('^FO9,9^BY2^BKN,N,60,Y^FN1^FS^FO9,99^FDx^FS'));
  await assert.doesNotReject(draw('^FO9,9^BY1^BAN,60,Y^FD1^FS^FO9,99^BY1^BAN,60,Y^FD ^FS'));
  await assert.rejects(draw('^FO9,9^BUN,60,Y^FDabc^FS'));
});
