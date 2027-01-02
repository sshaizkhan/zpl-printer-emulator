/** What a change in the designer must not touch: the other elements, on all labels, and how they are written. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import * as edit from '../designer/edit.mjs';
import { hasOpenPlaces, parametersOf, parse, withPlaces } from '../designer/parse.mjs';
import { propertiesOf, resizeField } from '../designer/properties.mjs';
import { previewOfLabel } from '../designer/slots.mjs';

const require = createRequire(import.meta.url);
const { VirtualPrinter, defaults } = require('../index.js');
const { PNG } = require('pngjs');

const PAPER = { width: 812, height: 600 };
const FONT = readFileSync(new URL('./block-font.hex', import.meta.url), 'utf8').trim();
const storeFonts = (on) =>
  on.receive(['BLOCK', 'OTHER'].map((name) => `~DYE:${name},A,T,${FONT.length / 2},,${FONT}`).join('\n'));
const printer = new VirtualPrinter({ ...defaults });
await storeFonts(printer);

const drawn = new Map();
async function draw(zpl) {
  if (!drawn.has(zpl)) drawn.set(zpl, (await printer.draw([zpl], PAPER))[0]);
  return drawn.get(zpl);
}
const allFields = (zpl) => parse(zpl).flatMap(({ fields }) => fields);
const widths = async (zpl) =>
  (await Promise.all(allFields(zpl).map((field) => draw(field.zpl)))).map((piece) => piece?.width);
const setProperty = (zpl, field, id, value, context) =>
  propertiesOf(field)
    .find((property) => property.id === id)
    .set(zpl, field, value, { fields: allFields(zpl), ...context });

const CODE = '^BCN,50^FD123456^FS';

test('a barcode that gets other bars does not change those that rely on its ^BY', async () => {
  for (const [zpl, expected] of [
    [`^XA^FO20,20^BY2${CODE}^FO20,120${CODE}^XZ`, `^XA^FO20,20^BY4${CODE}^BY2^FO20,120${CODE}^XZ`],
    [`^XA^FO20,20^BY2${CODE}^XZ^XA^FO20,20${CODE}^XZ`, `^XA^FO20,20^BY4${CODE}^BY2^XZ^XA^FO20,20${CODE}^XZ`],
    [`^XA^FO20,20${CODE}^XZ^XA^FO20,20${CODE}^XZ`, `^XA^FO20,20^BY4${CODE}^BY2^XZ^XA^FO20,20${CODE}^XZ`],
    // Nothing relies on it
    [`^XA^FO20,20^BY2${CODE}^FO20,120^BY3${CODE}^XZ`, `^XA^FO20,20^BY4${CODE}^FO20,120^BY3${CODE}^XZ`],
    [`^XA^FO20,20^BY2${CODE}^FO20,120^FDa^FS^XZ`, `^XA^FO20,20^BY4${CODE}^FO20,120^FDa^FS^XZ`],
    [`^XA^FO20,20^BCN,50^SN12^XZ^XA${CODE}^XZ`, `^XA^FO20,20^BY4^BCN,50^SN12^FS^BY2^XZ^XA${CODE}^XZ`],
  ]) {
    const before = await widths(zpl);
    const changed = setProperty(zpl, allFields(zpl)[0], 'moduleWidth', 4);
    assert.equal(changed, expected);
    assert.deepEqual((await widths(changed)).slice(1), before.slice(1));
    assert.equal(setProperty(changed, allFields(changed)[0], 'moduleWidth', 5), expected.replace('^BY4', '^BY5'));
  }
});

test('settings in a deleted element stay for the elements that rely on them', () => {
  const remove = (zpl, ...indexes) => {
    const [{ fields }] = parse(zpl);
    return edit.removeFields(
      zpl,
      fields,
      indexes.map((index) => fields[index])
    );
  };
  for (const [zpl, expected, ...indexes] of [
    [`^XA^FO1,1^BY4${CODE}^XZ^XA${CODE}^XZ`, `^XA^BY4^XZ^XA${CODE}^XZ`],
    ['^XA^FO1,1^FWR^FDa^FS^XZ^XA^FDb^FS^XZ', '^XA^FWR^XZ^XA^FDb^FS^XZ'],
    ['^XA^FO1,1^CF0,40^FDa^FS^XZ^XA^FDb^FS^XZ', '^XA^CF0,40^XZ^XA^FDb^FS^XZ'],
    ['^XA^LH30,20^FO1,1^LH5,5^FDa^FS^XZ^XA^GB9,9^FS^XZ', '^XA^LH30,20^LH5,5^XZ^XA^GB9,9^FS^XZ'],
    ['^XA^FO1,1^CI28^FDa^FS^XZ^XA^FDb^FS^XZ', '^XA^CI28^XZ^XA^FDb^FS^XZ'],
    ['^XA^FO1,1^CWK,E:A.TTF^AKN,9^FDa^FS^XZ^XA^AKN,9^FDb^FS^XZ', '^XA^CWK,E:A.TTF^XZ^XA^AKN,9^FDb^FS^XZ'],
    // Lengths in the unit that counts there
    ['^XA^FO1,1^MUM^CF0,5^FDa^FS^FO2,2^FDb^FS^XZ', '^XA^CF0,40^MUM^FO2,2^FDb^FS^XZ'],
    ['^XA^FO1,1^MUM^FDa^FS^CF0,5^XZ^XA^FDb^FS^XZ', '^XA^MUM^CF0,5^XZ^XA^FDb^FS^XZ'],
    // The unit and ^PA end with the label, and what a stored format sets does not count after it
    ['^XA^FO1,1^MUM^PA0,1,1,1^FDa^FS^XZ^XA^FDb^FS^XZ', '^XA^XZ^XA^FDb^FS^XZ'],
    ['^XA^DFR:A^FS^FO1,1^CF0,40^FDa^FS^XZ^XA^FDb^FS^XZ', '^XA^DFR:A^FS^XZ^XA^FDb^FS^XZ'],
    // What counts for the whole label
    ['^XA^FO1,1^POI^PW300^FDa^PQ2^FS^FO2,2^FDb^FS^XZ', '^XA^POI^PW300^PQ2^FO2,2^FDb^FS^XZ'],
    ['^XA^FO1,1^MUM^PW30^FDa^FS^XZ', '^XA^MUM^PW30^XZ'],
    // The field before it is still ended
    ['^XA^FO1,1^GB9,9^FO2,2^FDb^FS^FDc^FS^XZ', '^XA^FO1,1^GB9,9^FS^FDc^FS^XZ', 1],
    // Several
    [`^XA^FO1,1^BY4${CODE}^FO2,2^FWR^FDa^FS${CODE}^XZ`, `^XA^BY4^FWR${CODE}^XZ`, 0, 1],
  ])
    assert.equal(remove(zpl, ...(indexes.length ? indexes : [0])), expected);
});

test('a copied text looks the same with its characters and fonts, and leaves the others alone', async () => {
  for (const [setup, commands] of [
    ['^CI28', '^FO20,20^A0N,50^FD5 €^FS'],
    ['^CI13', '^FO20,20^A0N,50^FH^FDCaf_82^FS'],
    ['^CWK,E:BLOCK.TTF', '^FO20,20^AKN,40,40^FDAA^FS'],
    ['^CWK,E:BLOCK.TTF^FWR^CF0,40', '^FO20,20^AK^FDAA^FS'],
    ['^CWK,E:BLOCK.TTF^CFK,40', '^FO20,20^FDAA^FS'],
    ['', '^FO20,20^CWK,E:BLOCK.TTF^AKN,40,40^FDAA^FS'],
  ]) {
    const zpl = `^XA${setup}${commands}^XZ`;
    const [field] = allFields(zpl);
    const original = await draw(field.zpl);
    assert.ok(original.width);
    for (const other of ['', '^CI28', '^CWK,E:OTHER.TTF', '^CI0^CF0,30']) {
      const into = `^XA${other}^FO20,200^AKN,40^FD5 €^FS^XZ^XA^FO20,200^AKN,40^FD5 €^FS^XZ`;
      const before = await Promise.all(allFields(into).map((each) => draw(each.zpl)));
      const pasted = edit.pasteFields(into, parse(into)[0], [edit.copyField(field)], { dx: 0, dy: 0 });
      const after = await Promise.all(allFields(pasted).map((each) => draw(each.zpl)));
      assert.deepEqual(after, [before[0], original, before[1]], pasted);
    }
  }
  // What counts for the whole label is not copied
  const [field] = allFields('^XA^FO1,1^POI^PW300^FDa^PQ2^FS^XZ');
  assert.equal(edit.copyField(field), '^FO1,1^FDa^FS');
});

test('a label that becomes a stored format, or no longer is one, does not change the next one', () => {
  const zpl = '^XA^CF0,40^POI^PW300^BY4^FDa^FS^XZ\n^XA^FDb^FS^XZ';
  const stored = edit.setFormat(zpl, parse(zpl)[0], 'R:A.ZPL');
  assert.equal(stored, zpl.replace('^XA', '^XA\n^DFR:A.ZPL^FS').replace('\n^XA^FDb', '\n^XA^CF0,40^PW300^POI^FDb'));
  const [, { settings }] = parse(zpl);
  assert.deepEqual({ ...parse(stored)[1].settings, BY: 0 }, { ...settings, BY: 0 });
  const other = '^XA^DFR:A.ZPL^FS^CF0,40^FDa^FS^XZ\n^XA^FDb^FS^XZ';
  assert.equal(edit.setFormat(other, parse(other)[0], null), '^XA^CF0,40^FDa^FS^XZ\n^XA^CFA,9^FDb^FS^XZ');
});

/** Prints ZPL on a new printer: the images of its labels. */
async function printAll(zpl) {
  const images = [];
  const own = new VirtualPrinter({ ...defaults, width: '4', height: '3', sizeFromZpl: true });
  await storeFonts(own);
  own.on('label', (label) => images.push(label));
  await own.receive(zpl);
  return images;
}

test('for each command that lasts, a label is drawn as it is printed after one with it', async () => {
  const second = [
    '^FO20,30^A0N,30^FD5 é שלום^FS^FO20,80^AKN,30^FDAA^FS^FO20,130^FDc^FS',
    '^FO20,170^BCN,,N^FD12^FS^FO200,20^A0N,20^FE%^FDd^FS',
  ].join('');
  for (const command of [
    '^CWK,E:BLOCK.TTF',
    '^FE%',
    '^PA0,1,1,1',
    '^MUM',
    '^MUD,150,300',
    '^MUD,150,300^BY1,,20^LH10,10^CF0,20',
    '^MUI,1,1^CF0,.2',
    '^BY,,40',
    '^CF0,,30',
    '^PW400',
    '^LL300',
    '^MUM^PW50^LL30',
    '^LS-20^POI',
  ]) {
    const zpl = `^XA${command}^FO1,1^FDx^FS^XZ^XA${second}^XZ`;
    const [first, printed] = await printAll(zpl);
    const labels = parse(zpl);
    const [canvas] = await printAll(previewOfLabel(zpl, 1, {}));
    const dots = ({ image }) => PNG.sync.read(image).data;
    const isSized = /\^(?:PW|LL)/.test(command);
    if (!isSized) assert.ok(dots(canvas).equals(dots(printed)), command);
    assert.deepEqual([labels[1].width, labels[1].length], [labels[0].width, labels[0].length], command);
    if (isSized) assert.deepEqual([first.width, first.height], [printed.width, printed.height], command);
    // Each element alone is in the same place too. ^LS and ^POI are not drawn on the canvas.
    if (isSized || /LS/.test(command)) continue;
    const { data, width } = PNG.sync.read(printed.image);
    for (const field of labels[1].fields) {
      const piece = await draw(field.zpl);
      const row = Math.ceil(piece.width / 8);
      const bits = Buffer.from(piece.bits, 'base64');
      for (let y = 0; y < piece.height; y++)
        for (let x = 0; x < piece.width; x++) {
          const isBlack = (bits[y * row + (x >> 3)] >> (7 - (x & 7))) & 1;
          const isPrinted = data[((piece.y + y) * width + piece.x + x) * 4] < 128;
          if (isBlack) assert.ok(isPrinted, `${command}: ${field.zpl}`);
        }
    }
  }
});

test('a label has the size of the one before it, also after that has changed', () => {
  const zpl = '^XA^PW400^LL200^FDa^FS^XZ^XA^FDb^FS^XZ^XA^MUM^PW10^FDc^FS^XZ^XA^FDd^FS^XZ';
  const sizes = (text) => parse(text).map(({ width, length }) => [width, length]);
  assert.deepEqual(sizes(zpl), [
    [400, 200],
    [400, 200],
    [80, 200],
    [80, 200],
  ]);
  const wider = edit.setLabelCommand(zpl, parse(zpl)[0], 'PW', 600);
  assert.deepEqual(sizes(wider)[1], [600, 200]);
  assert.deepEqual(sizes(zpl.slice(zpl.indexOf('^XZ') + 3))[0], [null, null]);
  assert.deepEqual(sizes('^XA^DFR:A^FS^PW400^FDa^FS^XZ^XA^FDb^FS^XZ'), [
    [400, null],
    [null, null],
  ]);
});

test('a label that becomes a format leaves its settings to all labels that rely on them', async () => {
  const format = '^XA^DFR:G.ZPL^FS^FO5,5^FDthree^FS^XZ';
  for (const between of ['', format, format + format.replace('G.', 'H.')]) {
    const zpl = `^XA^CF0,60^FO20,20^FDone^FS^XZ${between}^XA^FO20,20^FDtwo^FS^XZ`;
    const stored = edit.setFormat(zpl, parse(zpl)[0], 'R:F.ZPL');
    assert.deepEqual((await widths(stored)).slice(1), (await widths(zpl)).slice(1), stored);
    assert.deepEqual(await widths(edit.setFormat(stored, parse(stored)[0], null)), await widths(zpl));
  }
});

test('a field after a recalled format has the settings of the format', async () => {
  const format = '^XA^DFR:F.ZPL^FS^CF0,60^LH60,60^FWR^BY4^FO0,0^FN1^FS^XZ';
  const nested = '^XA^DFR:N.ZPL^FS^XFR:F.ZPL^FS^XZ';
  for (const [stored, name] of [
    [format, 'F'],
    [format + nested, 'N'],
  ]) {
    const zpl = `${stored}^XA^XFR:${name}.ZPL^FS^FO0,100^FDabc^FS^FO0,200${CODE}^XZ^XA^FO9,9^FDnext^FS^XZ`;
    const on = new VirtualPrinter({ ...defaults, width: '4', height: '3', unit: '1' });
    const images = [];
    on.on('label', ({ image }) => images.push(PNG.sync.read(image)));
    await on.receive(zpl);
    for (const [i, label] of parse(zpl).slice(-2).entries()) {
      for (const field of label.fields.filter(({ kind }) => kind !== 'other')) {
        const piece = await draw(field.zpl);
        const isDark = (x, y) => images[i].data[(y * images[i].width + x) * 4] < 128;
        const row = Math.ceil(piece.width / 8);
        const bits = Buffer.from(piece.bits, 'base64');
        for (let y = 0; y < piece.height; y++)
          for (let x = 0; x < piece.width; x++) {
            if ((bits[y * row + (x >> 3)] >> (7 - (x & 7))) & 1) assert.ok(isDark(piece.x + x, piece.y + y), field.zpl);
          }
      }
    }
  }
  // Changes do not repeat what the format sets
  const zpl = `${format}^XA^XFR:F.ZPL^FS^FO0,100^FDabc^FS^FO0,200^FDdef^FS^XZ`;
  const [, { fields }] = parse(zpl);
  assert.equal(edit.removeFields(zpl, fields, [fields[1]]), zpl.replace('^FO0,100^FDabc^FS', ''));
});

test('a field that goes on after the last text is shown and moved where it is printed', async () => {
  const hello = '^FO20,20^A0N,30^FDHello^FS';
  for (const [zpl, moved] of [
    [`^XA${hello}^FT^A0N,30^FDWorld^FS^XZ`, `^XA${hello}^FT84,43^A0N,30^FDWorld^FS^XZ`],
    [`^XA^LH50,50${hello}^FT,60^A0N,30^FDWorld^FS^XZ`, `^XA^LH50,50${hello}^FT84,60^A0N,30^FDWorld^FS^XZ`],
    ['^XA^MUM^FO5,5^A0N,5^FDHello^FS^FT^A0N,5^FDWorld^FS^XZ', /\^FT15\.5,8\.875\^A0N,5\^FDWorld/],
  ]) {
    const [label] = parse(zpl);
    assert.ok(hasOpenPlaces(label));
    const fields = withPlaces(label, parse(await printer.place(zpl, PAPER)).at(-1));
    const [first, second, all] = [await draw(fields[0].zpl), await draw(fields[1].zpl), await draw(zpl)];
    assert.ok(second.x > first.x + first.width);
    assert.equal(second.x + second.width, all.x + all.width, zpl);
    const result = edit.moveFields(zpl, [{ field: fields[1], dx: 1, dy: 0 }]);
    if (typeof moved === 'string') assert.equal(result, moved);
    else assert.match(result, moved);
  }
  assert.equal(hasOpenPlaces(parse(`^XA${hello}^FT9,9^FDa^FS^XZ`)[0]), false);
});

test('an element that is put above another one stays where it is, also without a place of its own', async () => {
  const zpl = '^XA^FO20,20^A0N,30^FDHello^FS^FT^A0N,30^FDWorld^FS^FT^A0N,30^FDagain^FS^XZ';
  const [label] = parse(zpl);
  const fields = withPlaces(label, parse(await printer.place(zpl, PAPER)).at(-1));
  const beyond = '^XA^FO20,20^A0N,30^FDa^FS^FT^A0N,30^FDb^FS^A0N,30^FDcorner^FS^FT^A0N,30^FDc^FS^XZ';
  const placed = withPlaces(parse(beyond)[0], parse(await printer.place(beyond, PAPER)).at(-1));
  const reordered = edit.reorderField(beyond, parse(beyond)[0], placed[0], 1, placed);
  assert.match(reordered, new RegExp(`\\^FT${placed[3].x},${placed[3].y}\\^A0N,30\\^FDc`));
  for (const [index, step] of [
    [0, 1],
    [1, -1],
    [1, 1],
    [2, -1],
  ]) {
    const result = edit.reorderField(zpl, label, fields[index], step, fields);
    const [now, before] = [await draw(result), await draw(zpl)];
    assert.equal(now.x, before.x);
    assert.ok(Math.abs(now.width - before.width) <= 1, result); // a place is a whole dot
  }
});

/* Random designs, and every kind of change to them */

function randomFrom(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0; // mulberry32
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = (count) => Math.floor(next() * count);
  return { below, pick: (list) => list[below(list.length)], chance: (part) => next() < part };
}

const LASTING = [
  ...['^BY1', '^BY3,2,40', '^BY,,30', '^CFE,28', '^CFB,22', '^CFG,60', '^CFF,,26', '^FWR', '^FWN', '^FWB,1', '^LRY'],
  ...['^LRN', '^LH30,40', '^LH0,0', '^CI28', '^CI0', '^CI13', '^CI0,65,66', '^MUM', '^MUD', '^MUD,150,300', '^MUD,1,1'],
  ...[
    '^PA0,1,1,1',
    '^PA0',
    '^CW0,E:BLOCK.TTF',
    '^CW0,E:OTHER.TTF',
    '^CWQ,E:BLOCK.TTF',
    '^MUM^CFD,4^MUD',
    '^POI',
    '^PON',
  ],
  ...['^LS5', '^PW500', '^LL400', '^PMY'],
];
const CONTENTS = [
  '^FDab',
  '^A0N,30^FD5 €',
  '^A0N,30^FDAA',
  '^A0^FDA',
  '^FH^FDCaf_82',
  '^A0N,20^FDשלום',
  '^BCN,40,N^FD12',
  '^BCN^FD123',
  '^B3N,N,30^FDAB',
  '^BY2^BCN,30^FD1',
  '^BQN,2,2^FDHA,12',
  '^GB20,10,2',
  '^GB9,9,9,W',
  '^GSN,20,20^FDA',
  '^GS^FDB',
  '^FB90,2^FDa\\&b',
];

function randomDesign({ below, pick, chance }) {
  const some = (part) => (chance(part) ? pick(LASTING) : '');
  const label = () => {
    const parts = [chance(0.15) ? '^XA^DFR:A.ZPL^FS' : '^XA', some(0.3)];
    for (let left = 1 + below(3); left > 0; left--) {
      const [start, end] = [some(0.3), some(0.1)];
      const [command, ...others] = pick(CONTENTS).split(/(?=\^FD)/);
      const isEnded = chance(0.8);
      parts.push(some(0.15), `^FO${below(30)},${below(30)}`, start, command, some(0.1), ...others);
      parts.push(isEnded ? `${end}^FS` : '', isEnded ? some(0.15) : '', chance(0.3) ? '\n' : '');
    }
    return [...parts, '^XZ\n'].join('');
  };
  return Array.from({ length: 1 + below(3) }, label).join('');
}

// Everything that counts for a field, apart from what no field of its kind uses
function look(field, label) {
  const { settingsBefore: before, kind, tokens, x, y } = field;
  const at = (code) => tokens.findLast((token) => token.code === code)?.settings ?? before;
  const barcode = tokens.findLast(({ code }) => /^B[^Y]$/.test(code));
  const units = [...new Set(tokens.filter(({ code }) => /^(?:F[OB]|A@?|[BG].)$/.test(code)).map(({ unit }) => unit))];
  const isText = kind === 'text' || kind === 'symbol';
  const [, , , path] = parametersOf(tokens, 'A@');
  const own = tokens.findLast(({ code }) => code === 'A');
  const letter = own?.parameters[0] ?? field.settings.CF[0];
  return JSON.stringify({
    ...{ kind, x, y, units, home: before.LH, turn: before.FW, isReversed: field.isReversed, isWhite: field.isWhite },
    text: isText || kind === 'barcode' ? [edit.readContent(field), before.CI, before.PA] : null,
    font:
      isText && !tokens.some(({ code, parameters }) => /^(?:A@?|GS)$/.test(code) && /,\d/.test(parameters))
        ? before.CF
        : null,
    file: kind === 'text' ? (path ?? String((own ?? field).settings[`CW${letter}`] ?? '')) : null,
    bars: kind === 'barcode' ? at(barcode.code).BY : null,
    label: ['PO', 'PM', 'LS', 'PW', 'LL'].map((code) => label.settings[code]),
  });
}

// One change: { zpl, others }, where others are the elements before it that it is not about, as [label, field]
function randomChange(zpl, { below, pick, chance }) {
  const labels = parse(zpl);
  const label = pick(labels);
  const { fields } = label;
  const field = pick(fields);
  const all = labels.flatMap((each) => each.fields.map((of) => [each, of]));
  const except = (chosen) => all.filter(([, of]) => !chosen.includes(of));
  const kind = pick(['move', 'delete', 'delete', 'paste', 'cut', 'reorder', 'property', 'property', 'resize', 'slot']);
  if (kind === 'move') return [edit.moveFields(zpl, [{ field, dx: below(9), dy: below(9) }]), except([field])];
  if (kind === 'delete' || kind === 'cut') {
    const chosen = fields.filter((each) => each === field || chance(0.3));
    const left = edit.removeFields(zpl, fields, chosen);
    if (kind === 'delete') return [left, except(chosen)];
    const into = pick(parse(left));
    return [edit.pasteFields(left, into, chosen.map(edit.copyField), { dx: 0, dy: 0 }), except(chosen)];
  }
  if (kind === 'paste')
    return [edit.pasteFields(zpl, pick(labels), [field].map(edit.copyField), { dx: 1, dy: 1 }), except([])];
  if (kind === 'reorder') return [edit.reorderField(zpl, label, field, 1), except([field])];
  if (kind === 'resize' && field.kind === 'barcode') {
    const drag = { dx: below(200), dy: below(40), drawn: { width: 60, height: 40 } };
    return [resizeField(zpl, fields, field, 'se', drag), except([field])];
  }
  const width = propertiesOf(field).find(({ id }) => id === 'moduleWidth');
  const property = (kind === 'property' && chance(0.5) && width) || pick(propertiesOf(field));
  const values = { toggle: chance(0.5), content: 'x_€', number: 1 + below(9), length: 1 + below(60) };
  const [value] = property.options ? pick(property.options) : [values[property.type] ?? 'x'];
  return [property.set(zpl, field, value, { fields, width: 50, content: 'new' }), except([field])];
}

const countOf = (list) => list.reduce((counts, item) => counts.set(item, (counts.get(item) ?? 0) + 1), new Map());

test('no change of an element changes how another one prints', async () => {
  for (let seed = 1; seed <= 600; seed++) {
    const random = randomFrom(seed);
    let zpl = randomDesign(random);
    for (let step = 0; step < 3 && allFields(zpl).length; step++) {
      if (parse(zpl).some(({ fields }) => !fields.length)) break;
      const [next, others] = randomChange(zpl, random);
      const about = `seed ${seed}: ${zpl} -> ${next}`;
      const after = parse(next).flatMap((label) => label.fields.map((field) => [look(field, label), field]));
      const counts = countOf(after.map(([text]) => text));
      for (const [text, count] of countOf(others.map(([label, field]) => look(field, label))))
        assert.ok((counts.get(text) ?? 0) >= count, `${about}\n${text}\n${[...counts.keys()].join('\n')}`);
      // Some of them also as they are drawn
      if (seed % 40 === 0) {
        const pieces = await Promise.all(after.map(async ([, field]) => JSON.stringify(await draw(field.zpl))));
        for (const [, field] of others) assert.ok(pieces.includes(JSON.stringify(await draw(field.zpl))), about);
      }
      zpl = next;
    }
  }
});
