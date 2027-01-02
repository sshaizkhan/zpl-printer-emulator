import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { BARCODES } from '../designer/barcodes.mjs';
import { CsvError, matchColumns, parseCsv } from '../designer/csv.mjs';
import * as edit from '../designer/edit.mjs';
import { beautify } from '../designer/format.mjs';
import { align, distribute, hit, snap } from '../designer/geometry.mjs';
import { groupFields, regroup, ungroupFields, unitsOf, withGroups } from '../designer/groups.mjs';
import {
  readGraphicField,
  rememberPicture,
  resizeGraphicField,
  sizeOfGraphicField,
  toDots,
  toGraphicField,
} from '../designer/image.mjs';
import { fromLink, isLink, toLink } from '../designer/link.mjs';
import {
  describeField,
  fillIn,
  fillInWithOffsets,
  fillText,
  parse,
  tokenize,
  variablesOf,
} from '../designer/parse.mjs';
import { handlesOf, propertiesOf, resizeField } from '../designer/properties.mjs';
import { inUnit } from '../designer/settings.mjs';
import {
  checkable,
  formatOf,
  nextSlot,
  previewOf,
  previewOfLabel,
  printable,
  recall,
  shiftsOf,
  slotsOf,
  toFormatPath,
} from '../designer/slots.mjs';
import { describeLabelSize, labelSizeDots } from '../label-size.mjs';

const require = createRequire(import.meta.url);
const { VirtualPrinter, defaults, readLabel, render } = require('../index.js');
const { fields: fieldsIn } = require('../fields.js');
const { tokenize: tokenizeForCheck } = require('../check/tokens.js');

const printer = new VirtualPrinter({ ...defaults });
const PAPER = { width: 812, height: 600 };
const LABEL = `^XA
^FX A comment
^BY3^CF0,30
^FO10,20^BCN,50^FDone^FS
^FO5,6^BCN,50^FDtwo^FS
^FO7,8^FDthree^FS
^XZ`;

const fieldsOf = (zpl) => parse(zpl)[0].fields;
const only = (commands) => {
  const zpl = `^XA${commands}^XZ`;
  return [zpl, fieldsOf(zpl)[0]];
};
const inner = (zpl) => zpl.slice(3, -3);
const property = (field, id) => propertiesOf(field).find((other) => other.id === id);
const change = (commands, id, value, context = {}) => {
  const [zpl, field] = only(commands);
  return inner(property(field, id).set(zpl, field, value, { fields: [field], ...context }));
};

test('fields are found in ZPL, with where they stand and the settings before them', () => {
  const [label] = parse(LABEL);
  assert.deepEqual(
    label.fields.map(({ kind, x, y, start, end }) => [kind, x, y, LABEL.slice(start, end)]),
    [
      ['barcode', 10, 20, '^FO10,20^BCN,50^FDone^FS'],
      ['barcode', 5, 6, '^FO5,6^BCN,50^FDtwo^FS'],
      ['text', 7, 8, '^FO7,8^FDthree^FS'],
    ]
  );
  assert.equal(label.fields[1].zpl, '^XA^BY3^CF0,30^FO5,6^BCN,50^FDtwo^FS^XZ');
  assert.equal(label.fields[2].zpl, '^XA^CF0,30^FO7,8^FDthree^FS^XZ'); // ^BY does not matter for text
  assert.deepEqual([label.width, label.length], [null, null]);
});

test('several labels, sizes, units and unfinished fields', () => {
  const labels = parse('^XA^PW400^LL200^MUM^FO2,3^GB1,1^FO4,5^FDb^XZ\n^XA^FT9,9^FDc', { density: 8 });
  assert.deepEqual([labels[0].width, labels[0].length], [400, 200]);
  assert.deepEqual(
    labels.map(({ fields }) => fields.map(({ x, y }) => [x, y])),
    [
      [
        [16, 24],
        [32, 40],
      ],
      [[9, 9]],
    ]
  );
  const moved = edit.moveFields('^XA^MUM^FO2,3^FDa^FS^XZ', [
    { field: fieldsOf('^XA^MUM^FO2,3^FDa^FS^XZ')[0], dx: 4, dy: 0 },
  ]);
  assert.equal(moved, '^XA^MUM^FO2.5,3^FDa^FS^XZ');
});

test('commands are split like in the check', () => {
  const zpl = '^XA~DGR:A.GRF,2,1,FF00\n^GFB,3,3,1,^~^^FS^FX a ~ comment^FD50~60\n^A@N,30,30,E:X.TTF^FS ^XZ\n';
  const commands = tokenizeForCheck(zpl).filter(({ code }) => code);
  assert.deepEqual(
    tokenize(zpl).map(({ code, start }) => [code, start]),
    commands.map(({ code, start }) => [code, start])
  );
});

test('variables', () => {
  const zpl = '^FD{{ name }} {{order.id}} {{name}}^FS';
  assert.deepEqual(variablesOf(zpl), ['name', 'order.id']);
  assert.equal(fillIn(zpl, { name: 'A^B' }), '^FH^FDA_5EB {{order.id}} A_5EB^FS');
  assert.equal(fillText('{{a_b}} ^ {{c}}', { a_b: '~_5E' }), '~_5E ^ {{c}}');
});

test('changes leave the rest of the ZPL as it is', () => {
  const [label] = parse(LABEL);
  const { fields } = label;
  const [first, second, third] = fields;
  const moved = edit.moveFields(LABEL, [
    { field: first, dx: 1, dy: -50 },
    { field: third, dx: 2, dy: 2 },
  ]);
  assert.equal(moved, LABEL.replace('^FO10,20', '^FO11,0').replace('^FO7,8', '^FO9,10'));
  assert.equal(edit.removeFields(LABEL, fields, [second]), LABEL.replace('^FO5,6^BCN,50^FDtwo^FS\n', ''));
  assert.deepEqual(
    fieldsOf(edit.reorderField(LABEL, label, first, 1)).map((field) => edit.readContent(field)),
    ['two', 'one', 'three']
  );
  assert.equal(edit.reorderField(LABEL, label, first, -1), LABEL);
  const added = edit.addField(LABEL, label, '^FDx^FS', { x: 1, y: 1 });
  assert.equal(added, LABEL.replace('^XZ', '^FO1,1^FDx^FS\n^XZ'));
  assert.equal(edit.copyField(second), '^BY3^FO5,6^BCN,50^FDtwo^FS');
});

test('settings that other fields rely on stay', () => {
  const zpl = '^XA^FO1,1^BY4^CF0,40^BCN,9^FDa^FS^FO2,2^BCN,9^FDb^FS^XZ';
  const fields = fieldsOf(zpl);
  assert.equal(edit.removeFields(zpl, fields, [fields[0]]), '^XA^BY4^FO2,2^BCN,9^FDb^FS^XZ');
  assert.equal(edit.removeFields(zpl, fields, fields), '^XA^XZ');
  const own = edit.setBarcodeSize(LABEL, fieldsOf(LABEL)[0], { width: 2, height: 70 });
  const [, second] = LABEL.split('^FDone^FS');
  assert.equal(own, LABEL.replace('^BCN,50^FDone^FS', '^BY2^BCN,70^FDone^FS^BY3'));
  assert.ok(own.endsWith(second));
});

test('label settings', () => {
  const set = (zpl, code, value) => edit.setLabelCommand(zpl, parse(zpl)[0], code, value);
  assert.equal(set('^XA^FDx^FS^XZ', 'PW', 300), '^XA\n^PW300^FDx^FS^XZ');
  assert.equal(set('^XA^LL100,Y^XZ', 'LL', 300), '^XA^LL300,Y^XZ');
  const copies = (zpl, count) => edit.setCopies(zpl, parse(zpl)[0], count);
  assert.equal(copies('^XA^XZ', 1), '^XA^XZ');
  assert.equal(copies('^XA^XZ', 2), '^XA\n^PQ2^XZ');
  assert.equal(copies('^XA^PQ3^XZ', 1), '^XA^XZ');
  assert.equal(copies('^XA^PQ10,5,2,Y^XZ', 12), '^XA^PQ12,5,2,Y^XZ');
  assert.equal(copies('^XA^PQ10,5,2,Y^XZ', 1), '^XA^PQ1,5,2,Y^XZ');
  assert.deepEqual(labelSizeDots({ width: '4', height: '6', unit: '1', density: '8' }), { width: 812, height: 1218 });
  assert.deepEqual(labelSizeDots({ width: '10.16', height: '1', unit: '2', density: '12' }), {
    width: 1200,
    height: 118,
  });
});

test('texts are shown as they are printed', () => {
  const write = (commands, text) => {
    const [zpl, field] = only(commands);
    const result = edit.writeContent(zpl, field, text);
    assert.equal(edit.readContent(fieldsOf(result)[0]), text);
    return inner(result);
  };
  assert.equal(write('^FDa^FS', 'b ü'), '^FDb ü^FS');
  assert.equal(write('^FDa^FS', '5^ ~_'), '^FH^FD5_5E _7E_5F^FS');
  assert.equal(write('^FH\\^FDa^FS', 'x\\y'), '^FH\\^FDx\\5Cy^FS');
  assert.equal(write('^FB100,2^FDa^FS', 'a\nb'), '^FB100,2^FDa\\&b^FS');
  assert.equal(write('^BQN,2,3^FDHA,a^FS', 'b'), '^BQN,2,3^FDHA,b^FS');
  assert.equal(write('^BQN,2,3^FDHM,Aa^FS', 'b'), '^BQN,2,3^FDHA,b^FS'); // which are no capital letters
  assert.equal(write('^SN1,1,Y^FS', '7'), '^SN7,1,Y^FS');
  assert.equal(edit.readContent(only('^CI28^FH^FD_C3_A9_5e^FS')[1]), 'é^');
  assert.equal(describeField(only('^GB90,2,2^FS')[1], ''), 'Line');
  assert.equal(describeField(only('^GB90,50,50^FS')[1], ''), 'Filled box');
  assert.equal(describeField(only('^GB90,50,2^FS')[1], ''), 'Box');
});

test('properties are read from ZPL and written to it', () => {
  assert.equal(property(only('^CF0,40^FDa^FS')[1], 'fontHeight').get(only('^CF0,40^FDa^FS')[1]), 40);
  assert.equal(change('^CF0,40^FDa^FS', 'fontHeight', 50), '^CF0,40^A0N,50^FDa^FS');
  assert.equal(change('^FWR^A0,40,30^FDa^FS', 'font', 'D'), '^FWR^ADR,40,30^FDa^FS');
  assert.equal(change('^A0N,40^FDa^FS', 'block', true, { width: 99.6 }), '^A0N,40^FB100,2,0,L^FDa^FS');
  assert.equal(change('^FR^FDa^FS', 'reversed', false), '^FDa^FS');
  assert.equal(change('^GB10,10^FS', 'color', 'W'), '^GB10,10,,W^FS');
  assert.equal(change('^BQN,2,3^FDMA,a^FS', 'correction', 'H'), '^BQN,2,3^FDHA,a^FS');
  assert.equal(change('^BCN,50^FDa^FS', 'text', false), '^BCN,50,N^FDa^FS');
  assert.equal(change('^FO5,5^BCN,50^FDa^FS', 'x', 9), '^FO9,5^BCN,50^FDa^FS');
  // Every property can be read from every kind of field
  for (const commands of [
    '^FDa',
    '^FB9^FDa',
    '^BCN^FDa',
    '^BZN^FDa',
    '^GB9,9',
    '^GC9',
    '^GE9,9',
    '^GD9,9',
    '^XGA',
    '^XFA',
  ]) {
    const [zpl, field] = only(`${commands}^FS`);
    for (const { id, get, set } of propertiesOf(field)) {
      assert.notEqual(get(field), undefined, `${commands} ${id}`);
      assert.equal(parse(set(zpl, field, get(field), { fields: [field] }))[0].fields.length, 1, `${commands} ${id}`);
    }
  }
});

test('every barcode can become every other one, and is printed', async () => {
  for (const [from, { sample }] of Object.entries(BARCODES)) {
    const [zpl, field] = only(`^FO50,50^BCN,80^FD${sample}^FS`);
    const first = edit.changeBarcode(zpl, field, from);
    for (const to of Object.keys(BARCODES)) {
      const second = edit.changeBarcode(first, fieldsOf(first)[0], to);
      const [result] = fieldsOf(second);
      assert.equal(property(result, 'type').get(result), to);
      // The data fits all kinds, so one way around is enough to draw
      if (from !== 'BC') continue;
      const [piece] = await printer.draw([result.zpl], PAPER);
      assert.ok(piece?.width > 20, `${second}: ${piece?.error}`);
    }
  }
});

test('data stays in every barcode that can have it', () => {
  const changed = (data, code) => {
    const zpl = edit.changeBarcode(...only(`^BCN,80^FD${data}^FS`), code);
    return /\^FD(?:QA,)?([^^]*)/.exec(zpl)[1];
  };
  const others = Object.keys(BARCODES).filter((code) => !/^B[E8U9]$/.test(code));
  for (const data of ['98765432', '9876543']) {
    for (const code of others) assert.equal(changed(data, code), data, code);
    assert.equal(changed(data, 'BE'), BARCODES.BE.sample);
  }
  for (const [code, data] of [
    ['BE', '400638133393'],
    ['BE', '4006381333931'],
    ['B8', '9638507'],
    ['B8', '96385074'],
    ['BU', '03600029145'],
    ['BU', '036000291452'],
    ['B9', '0123456'],
    ['BK', '12-34:5'],
  ])
    assert.equal(changed(data, code), data, code);
  for (const [code, data] of [
    ['BE', '4006381333932'], // another check digit
    ['B8', '96385075'],
    ['BU', '036000291453'],
    ['B2', '12-34'],
    ['B1', 'AB'],
    ['BR', '123456789012345'],
  ])
    assert.equal(changed(data, code), BARCODES[code].sample, code);
});

test('handles resize fields', async () => {
  const resize = async (commands, handle, dx, dy) => {
    const [zpl, field] = only(commands);
    assert.ok(handlesOf(field).includes(handle));
    const [drawn] = await printer.draw([field.zpl], PAPER);
    return inner(resizeField(zpl, [field], field, handle, { dx, dy, drawn }));
  };
  assert.equal(await resize('^FO9,9^GB100,50,3^FS', 'se', 20, -90), '^FO9,9^GB120,1,3^FS');
  assert.equal(await resize('^FO9,9^GC100,3^FS', 'se', 20, 5), '^FO9,9^GC120,3^FS');
  assert.equal(await resize('^FO9,9^A0N,40^FB200,2^FDa^FS', 'e', 30, 5), '^FO9,9^A0N,40^FB230,2^FDa^FS');
  assert.equal(await resize('^FO9,9^BY2^BCN,50^FD1234^FS', 's', 500, 10), '^FO9,9^BY2^BCN,60^FD1234^FS');
  assert.equal(await resize('^FO9,9^BY2^BCN,50^FD1234^FS', 'se', 160, 10), '^FO9,9^BY4^BCN,60^FD1234^FS');
  assert.equal(await resize('^FO9,9^BY2^BCR,50^FD1234^FS', 'e', 10, 500), '^FO9,9^BY2^BCR,60^FD1234^FS');
  // The drawn letters are a bit smaller than the font
  assert.match(await resize('^FO9,9^A0N,40^FDText^FS', 'se', 0, 30), /\^A0N,(78|79|80)\^FD/);
  assert.match(await resize('^FO9,9^BXN,4,200^FDText^FS', 'se', 48, 48), /\^BXN,8,200/);
  assert.equal(await resize('^FO9,9^GB100,50,50^FS', 's', 0, 20), '^FO9,9^GB100,70,70^FS');
  assert.deepEqual(handlesOf(only('^GB100,3,3^FS')[1]), ['e']);
});

test('fields are drawn one by one, where they are printed', async () => {
  const pieces = await printer.draw(
    ['^XA^FO30,40^GB16,2,2^FS^XZ', '^XA^FO1,1^BEN,50^FDabc^FS^XZ', '^XA^FO1,1^A0N,30^FD^FS^XZ', '^XA^XGR:NO.GRF^FS^XZ'],
    PAPER
  );
  assert.deepEqual(pieces[0], { x: 30, y: 40, width: 16, height: 2, bits: Buffer.alloc(4, 255).toString('base64') });
  assert.ok(pieces[1].error);
  assert.equal(pieces[2], null);
  assert.match(pieces[3].error, /NO\.GRF/);
  // What is white or reversed is drawn in black, to be colored on the canvas
  for (const commands of ['^FO30,40^GB16,2,2,W^FS', '^FO30,40^FR^GB16,2,2^FS', '^LRY^FO30,40^GB16,2,2^FS']) {
    const [, field] = only(commands);
    assert.ok(field.isWhite || field.isReversed);
    assert.deepEqual(await printer.draw([field.zpl], PAPER), [pieces[0]]);
  }
});

test('a stored graphic is drawn when the label brings it along', async () => {
  const [{ fields }] = parse('~DGR:A.GRF,2,1,FFFF\n^XA^FO8,8^XGR:A.GRF^FS^XZ');
  const [piece] = await printer.draw([fields[0].zpl], PAPER);
  assert.deepEqual([piece.x, piece.y, piece.width, piece.height], [8, 8, 8, 2]);
  assert.equal(printer.storage.files.size, 0); // and not stored in the printer
});

test('a picture is printed dot by dot', async () => {
  const [width, height] = [203, 40];
  // White and black rows, short and long runs, and a gradient
  const gray = Uint8Array.from({ length: width * height }, (_, i) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    if (y < 8) return y < 4 ? 255 : 0;
    return y < 20 ? (x < 90 ? 0 : 255) : (x / width) * 255;
  });
  for (const options of [{}, { dither: false }, { invert: true, brightness: 20 }]) {
    const dots = toDots(gray, width, options);
    dots[0] = dots[width - 1] = dots[width * (height - 1)] = dots[width * height - 1] = 1; // so that nothing is cropped
    const zpl = `^XA^FO10,10${toGraphicField(dots, width)}^FS^XZ`;
    const [piece] = await printer.draw([zpl], PAPER);
    const bytes = Buffer.from(piece.bits, 'base64');
    const row = Math.ceil(width / 8);
    const printed = Array.from(dots, (_, i) => {
      const x = i % width;
      return (bytes[Math.floor(i / width) * row + (x >> 3)] >> (7 - (x & 7))) & 1;
    });
    assert.deepEqual([piece.width, piece.height], [width, height]);
    assert.deepEqual(printed, Array.from(dots));
    assert.deepEqual(await printer.check(zpl), []);
  }
});

test('snapping, aligning and selecting on the canvas', () => {
  const box = (x, y, width, height) => ({ x, y, width, height });
  assert.deepEqual(snap(box(103, 50, 60, 20), [box(100, 200, 50, 50)], 5), {
    dx: -3,
    dy: 0,
    guides: [{ axis: 'x', at: 100 }],
  });
  assert.deepEqual(align([box(10, 0, 20, 5)], 'center', box(0, 0, 100, 100)), [{ dx: 30, dy: 0 }]);
  assert.deepEqual(align([box(10, 0, 20, 5), box(50, 9, 10, 5)], 'right'), [
    { dx: 30, dy: 0 },
    { dx: 0, dy: 0 },
  ]);
  assert.deepEqual(
    distribute([box(0, 0, 10, 1), box(90, 0, 10, 1), box(20, 0, 10, 1)], 'x').map(({ dx }) => dx),
    [0, 0, 25]
  );
  // A click inside a frame selects what is in it
  const frame = { box: box(0, 0, 100, 100), hollow: 2 };
  const text = { box: box(40, 40, 20, 20) };
  assert.equal(hit([text, frame], { x: 50, y: 50 }, 1), text);
  assert.equal(hit([text, frame], { x: 1, y: 50 }, 1), frame);
  assert.equal(hit([text, frame], { x: 20, y: 20 }, 1), undefined);
});

test('variables with other delimiters, and where they stand', () => {
  const dollar = { open: '${', close: '}' };
  assert.deepEqual(variablesOf('^FD${a} {{b}} ${ a }^FS', dollar), ['a']);
  assert.equal(fillIn('^FD${a}{{b}}^FS', { a: '1', b: '2' }, dollar), '^FD1{{b}}^FS');
  assert.equal(fillIn('{{constructor}}', {}), '{{constructor}}');

  assert.equal(fillIn('^FD{{a}}!^FS', { a: '' }), '^FD!^FS'); // an empty cell of a table

  const zpl = '^FD{{a}}x{{bb}}y^FS';
  const { text, toOriginal } = fillInWithOffsets(zpl, { a: 'longer' });
  assert.equal(text, '^FDlongerx{{bb}}y^FS');
  for (const part of ['^FD', 'x', '{{bb}}', 'y', '^FS'])
    assert.equal(toOriginal(text.indexOf(part)), zpl.indexOf(part), part);
  assert.equal(toOriginal(text.indexOf('nger')), zpl.indexOf('{{a}}'));
});

test('counters, dates, symbols and text areas', async () => {
  assert.equal(change('^FO1,1^A0N,30^SN001,1,Y^FS', 'content', '050'), '^FO1,1^A0N,30^SN050,1,Y^FS');
  assert.equal(change('^FO1,1^A0N,30^SN001,1,Y^FS', 'step', 5), '^FO1,1^A0N,30^SN001,5,Y^FS');
  assert.equal(change('^FO1,1^A0N,30^SN001,1,Y^FS', 'zeros', false), '^FO1,1^A0N,30^SN001,1,N^FS');
  assert.equal(change('^FO1,1^FC%^FD%d^FS', 'clock', '%H:%M'), '^FO1,1^FC%^FD%H:%M^FS');
  assert.equal(change('^FO1,1^GSN,30,30^FDA^FS', 'symbol', 'C'), '^FO1,1^GSN,30,30^FDC^FS');
  assert.equal(change('^FO1,1^TBN,200,50^FDx^FS', 'blockHeight', 80), '^FO1,1^TBN,200,80^FDx^FS');
  for (const [commands, handles] of [
    ['^FO1,1^GSN,30,30^FDA^FS', ['se']],
    ['^FO1,1^TBN,200,50^FDxxxx^FS', ['e', 's']],
  ]) {
    const [, field] = only(commands);
    assert.deepEqual(handlesOf(field), handles);
    const [piece] = await printer.draw([field.zpl], PAPER);
    assert.ok(piece.width > 5, commands);
  }
});

test('a font can be a stored file', async () => {
  // A has one filled square, so that it can be told from the built-in fonts
  const font = readFileSync(new URL('./block-font.hex', import.meta.url), 'utf8').trim();
  assert.equal(change('^FO1,1^A0R,30^FDA^FS', 'font', 'E:BLOCK.TTF'), '^FO1,1^A@R,30,,E:BLOCK.TTF^FDA^FS');
  assert.equal(change('^FO1,1^A@R,30,20,E:BLOCK.TTF^FDA^FS', 'font', '0'), '^FO1,1^A0R,30,20^FDA^FS');

  const own = new VirtualPrinter({ ...defaults });
  const isBlock = async (commands) => {
    const [, field] = only(commands);
    const [{ width, height, bits }] = await own.draw([field.zpl], PAPER);
    const row = Math.ceil(width / 8) * 8;
    const dark = Buffer.from(bits, 'base64').reduce(
      (sum, byte) => sum + byte.toString(2).replaceAll('0', '').length,
      0
    );
    return dark === width * height && row >= width && width > 20;
  };
  const uses = ['^FO1,1^A@N,40,40,E:BLOCK.TTF^FDA^FS', '^CWQ,E:BLOCK.TTF^FO1,1^AQN,40,40^FDA^FS'];
  for (const commands of uses) assert.equal(await isBlock(commands), false, commands);
  await own.receive(`~DYE:BLOCK,A,T,${font.length / 2},,${font}`);
  for (const commands of uses) assert.equal(await isBlock(commands), true, commands);
  assert.deepEqual(own.files, [{ name: 'E:BLOCK.TTF', size: font.length / 2 }]);

  const labels = [];
  own.on('label', ({ zpl }) => labels.push(zpl));
  await own.receive(`^XA${uses[0]}^XZ`);
  assert.deepEqual(labels, [`^XA${uses[0]}^XZ`]); // the font is left out

  const problems = await own.check(`^XA${uses[0]}^FO1,90^A@N,40,40,E:OTHER.TTF^FDA^FS^XZ`);
  assert.deepEqual(
    problems.map(({ severity, message }) => `${severity} ${message}`),
    ['info The font E:OTHER.TTF is not stored here, so another one is printed']
  );
});

test('beautified ZPL has a line for each field, and prints the same', () => {
  const zpl = '~DGR:A.GRF,1,1,F0^xa^PW300^FX note^FS^fo1,2^A0N,30^FDa ~ B^FS^BY3^FO1,1\n^BCN,50^FDx^FS^XZ ! U1 beep 1';
  const pretty = beautify(zpl);
  assert.deepEqual(pretty.trimEnd().split('\n'), [
    '~DGR:A.GRF,1,1,F0',
    '^XA',
    '^PW300',
    '^FX note^FS',
    '^FO1,2^A0N,30^FDa ~ B^FS',
    '^BY3',
    '^FO1,1^BCN,50^FDx^FS',
    '^XZ ! U1 beep 1',
  ]);
  assert.equal(beautify(pretty), pretty);
  assert.equal(beautify(''), '\n');
});

test('tables are read with any usual separator', () => {
  assert.deepEqual(parseCsv('\uFEFFName;Order\r\n"A; ""B""\nC";1,5\r\n\r\nD'), {
    columns: ['Name', 'Order'],
    rows: [
      ['A; "B"\nC', '1,5'],
      ['D', ''],
    ],
  });
  assert.deepEqual(parseCsv('a\tb\n1\t2').rows, [['1', '2']]);
  assert.deepEqual(parseCsv('only\nx').rows, [['x']]);
  assert.deepEqual(parseCsv(' \n').rows, []);
  assert.deepEqual(
    matchColumns(
      ['order_no', 'City', 'x'].map((name) => ({ name })),
      ['city', 'Order No']
    ),
    { order_no: 1, City: 0 }
  );
});

test('a table can tell its separator, as for Excel', () => {
  for (const separator of [';', ',', '\t', '|']) {
    const table = `Name${separator}Size\r\nA${separator}1`;
    for (const start of [`sep=${separator}`, `\uFEFFSEP=${separator}`, `"sep=${separator}"`])
      assert.deepEqual(parseCsv(`${start}\r\n${table}`), { columns: ['Name', 'Size'], rows: [['A', '1']] });
  }
  assert.deepEqual(parseCsv('sep=;\nonly, one\nx').columns, ['only, one']);
  assert.deepEqual(parseCsv('sep=x\n1').columns, ['sep=x']);
});

const canDeflate = (() => {
  try {
    return !!new CompressionStream('deflate-raw');
  } catch {
    return false; // Node.js 18. Browsers have it.
  }
})();

test('links contain the whole label', { skip: !canDeflate }, async () => {
  const design = {
    name: 'Größe',
    zpl: '^XA^FDé ${x}^FS^XZ',
    values: { x: '1&2' },
    delimiters: { open: '${', close: '}' },
  };
  const link = `#${await toLink(design, 12)}`;
  assert.match(link, /^#zplz=[\w-]+&/);
  assert.ok(isLink(link));
  assert.deepEqual(await fromLink(link), { ...design, density: 12 });

  await assert.rejects(fromLink(link.slice(0, 20)));
  const bomb = `#${await toLink({ zpl: '0'.repeat(6_000_000) }, 8)}`;
  assert.ok(bomb.length < 20_000);
  await assert.rejects(fromLink(bomb), /too large/);
});

test('links can also be written by other programs', async () => {
  const plain = await fromLink(`#zpl=${Buffer.from('^XA^FD>>>???^FS^XZ').toString('base64')}`);
  assert.equal(plain.zpl, '^XA^FD>>>???^FS^XZ');
  assert.equal(isLink('#examples/host-status'), false);
});

test('Beautify keeps the text between commands', () => {
  assert.equal(
    beautify('! U1 getvar "device.name"\r\n^xa^fo9,9^gb9,9,9^fs^xz the end'),
    '! U1 getvar "device.name"\n^XA\n^FO9,9^GB9,9,9^FS\n^XZ the end\n'
  );
  assert.equal(beautify(' no commands '), 'no commands\n');
});

test('a wide image is compressed', () => {
  // More than 400 characters in a row need two letters that repeat them
  const dots = new Uint8Array(3400);
  dots[3399] = 1;
  assert.equal(toGraphicField(dots, 3400), '^GFA,425,425,425,z0z0hO01');
});

test('the kind of a GS1 DataBar changes with data that suits it', () => {
  const changed = change('^FO9,9^BRN,1,2^FD0123456789012^FS', 'kind', '6');
  assert.match(changed, /\^BRN,6,2/);
});

test('a symbol keeps its proportions when it is resized', () => {
  const zpl = '^XA^FO9,9^GSN,64,32^FDA^FS^XZ';
  const fields = fieldsOf(zpl);
  const drawn = { width: 32, height: 64 };
  const resized = resizeField(zpl, fields, fields[0], 'se', { dx: 0, dy: 64, drawn });
  assert.match(resized, /\^GSN,128,64/);
});

test('the size of a label is described in its unit and in mm', () => {
  assert.equal(describeLabelSize({ width: '4', height: '6', unit: '1' }), '4 x 6 in (101.6 x 152.4 mm)');
  assert.equal(describeLabelSize({ width: '10', height: '5', unit: '2' }), '10 x 5 cm (100.0 x 50.0 mm)');
  assert.equal(describeLabelSize({ width: '', height: '', unit: '9' }), '4 x 6 in (101.6 x 152.4 mm)');
});

const graphic = (command) => tokenize(command)[0];

test('images are read in every form in which they are text', async () => {
  // 16 x 5: a line, the same again, black, white, and a pattern
  const rows = ['FF00', 'FF00', 'FFFF', '0000', 'A5A5'].join('');
  const expected = Array.from(Buffer.from(rows, 'hex'), (byte) => byte.toString(2).padStart(8, '0')).join('');
  const base64 = (bytes) => bytes.toString('base64');
  for (const data of [
    rows,
    `HFH0\r\n:!,A5A5`, // repeats, a row like the last one, and the rest of a row
    `:B64:${base64(Buffer.from(rows, 'hex'))}:0000`,
    `:Z64:${base64(deflateSync(Buffer.from(rows, 'hex')))}:0000`,
  ]) {
    const { dots, width, height } = await readGraphicField(graphic(`^GFA,10,10,2,${data}`));
    assert.deepEqual([width, height, dots.join('')], [16, 5, expected], data);
  }
  const wide = `^GFA,250,250,250,${'0'.repeat(500)}`;
  const counted = await readGraphicField(graphic('^GFA,250,250,250,zK0'.replace('K', 'jK')));
  assert.deepEqual(counted.dots, (await readGraphicField(graphic(wide))).dots); // 400 + 80 + 5, and the rest is white
  await assert.rejects(readGraphicField(graphic('^GFC,4,4,1,abcd')), /binary/);
  assert.equal(sizeOfGraphicField(graphic('^GFA,x')), null);
});

test('an image keeps its picture when it is resized', async () => {
  // A black square of 20 dots in a white one of 40
  const gray = Uint8Array.from({ length: 1600 }, (_, i) =>
    Math.abs((i % 40) - 19.5) < 10 && Math.abs(Math.floor(i / 40) - 19.5) < 10 ? 0 : 255
  );
  const command = toGraphicField(toDots(gray, 40, { dither: false }), 40);
  const resize = async (text, width, height = width) => resizeGraphicField(graphic(text), { width, height });
  const count = async (text) => (await readGraphicField(graphic(text))).dots.reduce((sum, dot) => sum + dot, 0);
  assert.equal(await resize(command, 40), command);
  assert.equal(await count(await resize(command, 80)), 1600);
  assert.equal(await count(await resize(command, 80, 40)), 800);

  const small = await resize(command, 20);
  assert.equal(await count(small), 100);
  assert.deepEqual(sizeOfGraphicField(graphic(small)), { width: 20, height: 20 }); // not 24, which its rows have
  assert.equal(await resize(small, 40), command); // nothing was lost

  // Grays are patterns again in the new size
  const pattern = toGraphicField(toDots(new Uint8Array(6400).fill(128), 80), 80);
  const larger = await count(await resize(pattern, 160));
  assert.ok(Math.abs(larger / 25600 - 0.5) < 0.05, `${larger} of 25600 dots`);

  // The picture that it was made of counts more than its dots. Only the latest ones are kept.
  rememberPicture(command, { gray: new Uint8Array(4), columns: 2, rows: 2, width: 40, height: 40, dither: false });
  assert.equal(await count(await resize(command, 16)), 256);
  for (let i = 0; i < 20; i++) rememberPicture(`^GFA,${i}`, {});
  assert.equal(await count(await resize(command, 16)), 64);
});

test('images are resized by their handles and properties', async () => {
  const resize = async (commands, handle, dx, dy, drawn = { width: 40, height: 40 }) => {
    const [zpl, field] = only(commands);
    return inner(await resizeField(zpl, [field], field, handle, { dx, dy, drawn }));
  };
  const black = toGraphicField(new Uint8Array(1600).fill(1), 40);
  assert.deepEqual(handlesOf(only(`${black}^FS`)[1]), ['e', 's', 'se']);
  assert.match(await resize(`${black}^FS`, 'e', 40, 40), /^\^GFA,400,400,10,/);
  assert.match(await resize(`${black}^FS`, 's', 40, 40), /^\^GFA,400,400,5,/);
  assert.match(await resize(`${black}^FS`, 'se', 60, 20), /^\^GFA,800,800,10,/);
  assert.match(await resize(`${black}^FS`, 'se', -90, -90), /^\^GFA,1,1,1,/);
  const [zpl, field] = only(`${black}^FS`);
  assert.match(inner(await property(field, 'width').set(zpl, field, 80)), /^\^GFA,800,800,10,/);

  assert.equal(await resize('^XGR:A.GRF,2^FS', 'se', 20, 20), '^XGR:A.GRF,3,2^FS');
  assert.equal(await resize('^XGR:A.GRF,2,2^FS', 'e', 400, 0), '^XGR:A.GRF,10,2^FS');
  assert.equal(await resize('^IMR:A.GRF^FS', 's', 0, 40), '^XGR:A.GRF,1,2^FS');
  assert.equal(change('^XGR:A.GRF^FS', 'width', 4), '^XGR:A.GRF,4,1^FS');
  assert.deepEqual(handlesOf(only('^GFA,x^FS')[1]), []);
});

test('groups are comments in their elements', async () => {
  const [first, second] = ['^FO1,2^FDone^FS', '^FO3,4^FDtwo^FS'];
  const zpl = `^XA${first}${second}^FO5,6^FXgroup 3^FDthree^FS^FDfour^FS^XZ`;
  const fields = fieldsOf(zpl);
  assert.deepEqual(
    fields.map(({ group }) => group),
    [null, null, null, null]
  ); // the rest of group 3 is gone
  const grouped = groupFields(zpl, fields, [fields[3], fields[0], fields[2]]);
  assert.equal(inner(grouped), `^FO1,2^FXgroup 4^FDone^FS${second}^FO5,6^FXgroup 4^FDthree^FS^FXgroup 4^FDfour^FS`);
  const now = fieldsOf(grouped);
  assert.deepEqual(
    now.slice(0, 3).map(({ group }) => group),
    [4, null, 4]
  );
  assert.deepEqual(withGroups(now, [0, 1]), [0, 1, 2]);
  assert.deepEqual(unitsOf(now, now.slice(0, 3)), [[0, 2], [1]]);
  assert.deepEqual(unitsOf(now, now.slice(0, 2)), [[0], [1]]); // only a part of the group
  assert.equal(inner(ungroupFields(grouped, now.slice(0, 3))).includes('^FO5,6^FDthree^FS'), true);

  const copies = [now[0], now[1], now[2]].map(edit.copyField);
  assert.deepEqual(
    regroup(copies, now).map((text) => /\^FX[^^]*/.exec(text)?.[0]),
    ['^FXgroup 5', undefined, '^FXgroup 5']
  );
  assert.equal(regroup([copies[0]], now)[0], first); // one alone is no group
  assert.ok(!now[0].zpl.includes('^FX'));
});

test('fields of stored formats have a number, a name and a value', async () => {
  const [zpl, field] = only('^FO1,1^A0N,30^FH^FDA_5E^FS');
  const [other] = fieldsOf('^XA^FN1^FDx^FS^XZ');
  const set = property(field, 'slot').set(zpl, field, true, { fields: [field, other], prompt: 'My "name"' });
  assert.equal(inner(set), '^FO1,1^A0N,30^FN2"My name"^FS');
  const [slot] = fieldsOf(set);
  assert.deepEqual(
    propertiesOf(slot)
      .slice(2, 5)
      .map(({ id }) => id),
    ['slotPrompt', 'slotNumber', 'slot']
  );
  assert.equal(describeField(slot, ''), 'My name');
  assert.equal(inner(property(slot, 'slot').set(set, slot, false, { content: 'a^b' })), '^FO1,1^A0N,30^FH^FDa_5Eb^FS');
  assert.equal(change('^FN1"a"^FS', 'slotNumber', 12), '^FN12"a"^FS');
  assert.equal(change('^FN1"a"^FS', 'slotPrompt', ''), '^FN1^FS');
  assert.equal(change('^BQN,2,3^FN1^FS', 'slot', false), '^BQN,2,3^FDQA,^FS');
  assert.equal(property(only('^FN1^FDx^FS')[1], 'slot'), undefined); // what a label gives to a format
  assert.equal(edit.toSlot('^XA^GB1,1^FS^XZ', fieldsOf('^XA^GB1,1^FS^XZ')[0], 1), '^XA^FN1^GB1,1^FS^XZ');
  assert.equal(nextSlot([]), 1);

  const labels = parse('^XA^FN2^FS^FN1^FS^FN2"b"^FS^FN2"c"^FS^FN3^FS^FN3^FDx^FS^XZ');
  assert.deepEqual(
    slotsOf(labels).map(({ name, label }) => [name, label]),
    [
      ['^FN1', '^FN1'],
      ['^FN2', 'b (^FN2)'],
    ]
  );
  const preview = (commands, values = {}) => inner(previewOf(only(commands)[1], values));
  assert.equal(preview('^FN1^FS'), '^FDField 1^FS');
  assert.equal(preview('^FN1"b"^FS', { '^FN1': '{{x}}' }), '^FD{{x}}^FS');
  assert.equal(preview('^BCN,50^FN1^FS'), '^BCN,50^FD12345678^FS');
  assert.equal(preview('^B4N,50^FN1^FS'), '^B4N,50^FD12345678^FS');
  assert.equal(preview('^FN1^FS^FN1^FDx^FS'), '^FDx^FS');
});

test('a stored format is printed with its values', async () => {
  assert.deepEqual(['ship', 'E:a.zpl', 'x:y:z', ''].map(toFormatPath), ['R:SHIP.ZPL', 'E:A.ZPL', null, null]);
  const zpl = '^XA\n^CI28\n^FO20,20^A0N,30^FN1^FS\n^FO20,60^BQN,2,3^FN2^FS\n^XZ';
  const format = edit.setFormat(zpl, parse(zpl)[0], 'R:A.ZPL');
  assert.equal(format, zpl.replace('^XA', '^XA\n^DFR:A.ZPL^FS'));
  const [label] = parse(format);
  assert.equal(formatOf(label), 'R:A.ZPL');
  assert.match(edit.setFormat(format, label, 'E:B.ZPL'), /\^DFE:B\.ZPL\^FS/);
  assert.equal(edit.setFormat(format, label, null), '^XA\n^CI28\n^FO20,20^A0N,30^FN1^FS\n^FO20,60^BQN,2,3^FN2^FS\n^XZ');
  assert.equal(edit.setFormat(zpl, parse(zpl)[0], null), zpl);
  assert.equal(recall(label, { '^FN1': 'a^b' }), '^XA^CI28\n^XFR:A.ZPL^FS\n^FN1^FH^FDa_5Eb^FS\n^XZ');
  assert.match(
    recall(label, {}, () => 'x'),
    /\^FN2\^FDQA,x\^FS/
  );

  const own = new VirtualPrinter({ ...defaults });
  const printed = [];
  own.on('label', ({ zpl: source }) => printed.push(fieldsIn(source).map(({ data }) => data)));
  const sent = printable(format, [{ '^FN1': 'a', '^FN2': 'b' }, { '^FN1': 'c' }]);
  assert.equal(sent.match(/\^DF/g).length, 1);
  await own.receive(sent);
  assert.deepEqual(printed, [['a', 'b'], ['c']]);

  // With variables, the format itself changes. One that is recalled already is left alone.
  assert.equal(printable(format.replace('^FN2', '^FD{{x}}'), [{ x: '1' }, { x: '2' }]).match(/\^DF/g).length, 2);
  const both = `${format}\n^XA^XFA^FS^FN1^FDown^FS^XZ`;
  assert.equal(printable(both, [{ '^FN1': 'a' }]), both);
  assert.equal(checkable(both, { '^FN1': 'a' }).text, both);
});

test('mistakes in a stored format are found where they are', async () => {
  const zpl = '^XA^DFR:A.ZPL^FS^PW812^FO1,90^FD{{x}}^FS^FO20,20^A0N,60^FN1"Name"^FS^FO1,1^FN2^FS^XZ';
  assert.equal(checkable(zpl, {}).text, zpl);
  const { text, toOriginal } = checkable(zpl, { x: 'long value', '^FN1': 'M'.repeat(80) });
  const [problem, ...others] = await printer.check(text);
  assert.match(problem.message, /does not fit/);
  assert.deepEqual(others, []);
  assert.equal(zpl.slice(toOriginal(problem.start), toOriginal(problem.end)), '^FO20,20^A0N,60^FN1"Name"');
});

/** The dots of a whole label, as { x, y, width, height, bits }. */
const print = async (zpl) => (await printer.draw([zpl], PAPER))[0];
const dataIn = (zpl) => fieldsIn(zpl).map(({ data }) => data);

test('values of variables are printed as they are', async () => {
  const values = { total: '1,000', sku: 'AB_12C', code: '1^2~3', mark: '\\5E' };
  for (const [commands, printed] of [
    ['^FD{{sku}}^FS', 'AB_12C'],
    ['^FD{{sku}} _5E {{code}}^FS', 'AB_12C _5E 1^2~3'], // the ^FH must not change what is there
    ['^FH^FD{{sku}} _5E{{code}}^FS', 'AB_12C ^1^2~3'],
    ['^FH\\^FD{{mark}} \\5E {{sku}}^FS', '\\5E ^ AB_12C'],
    ['^FD{{code}}^FH^FS', '1^2~3'],
    ['^BCN,50^FD{{code}}^FS', '1^2~3'],
    ['^BQN,2,5^FDQA,{{code}}^FS', '1^2~3'],
    ['^FD{{code}} {{not_20}}^FS', '1^2~3 {{not_20}}'], // without a value, its name stays
    ['^SN{{sku}},1,Y^FS', 'AB_12C'],
    ['^SN{{code}},1,Y^FS', '1^2~3'],
    ['^SN_{{total}},1,Y^FS', '_1,000'],
    ['^FH#^SN{{total}},1,Y^FS', '1,000'],
  ]) {
    const zpl = `^XA^FO20,20${commands}^XZ`;
    assert.deepEqual(dataIn(fillIn(zpl, values)), [printed], commands);
  }
  assert.equal(fillIn('^SN{{n}},5,Y^FS', { n: '1,000' }), '^FH^SN1_2C000,5,Y^FS');
  assert.equal(fillIn('^FXa {{n}}^FS^GB{{n}},5^FS', { n: '~1' }), '^FXa  1^FS^GB 1,5^FS');
  assert.equal(fillIn('^FB90,2^FD{{n}}^FS^FD{{n}}^FS', { n: 'a\r\nb' }), '^FB90,2^FDa\\&b^FS^FDa b^FS');

  const zpl = '^XA^FO1,1^FDa_b{{x}}c^FS^FO9,9^FDend^FS^XZ';
  const { text, toOriginal } = fillInWithOffsets(zpl, { x: '^' });
  assert.equal(text, '^XA^FO1,1^FH^FDa_5Fb_5Ec^FS^FO9,9^FDend^FS^XZ');
  for (const part of ['^FO1', '^FO9', 'end']) assert.equal(toOriginal(text.indexOf(part)), zpl.indexOf(part), part);
});

test('values with characters that start codes in a barcode or text box are printed as they are', async () => {
  const scan = async (zpl) => (await readLabel(await render(zpl, defaults), [])).barcodes.map(({ data }) => data);
  for (const [commands, value, printed = value] of [
    ['^BY2^BCN,60^FD{{v}}^FS', 'A>B'],
    ['^BY2^B7N,6^FD{{v}}^FS', 'C:\\new\\\\x\\&y'],
    ['^BY2^BCN,60^FD{{v}}^FS', 'X>5Y'],
    ['^BY2^BCN,60^FD{{v}}^FS', '>;12'],
    ['^BY2^BCN,60^FD>:N{{v}}^FS', '1>8^2', 'N1>8^2'], // the codes of the ZPL itself still count
    ['^BY2^BCN,60,,,,A^FD{{v}}^FS', 'A>5B'], // here > is a character
    ['^BY2^BCN,60,,,,A^FD>:{{v}}^FS', 'A>5B'],
    ['^BY2^BAN,60^FD{{v}}^FS', 'A>B'],
    ['^BXN,6,200^FD{{v}}^FS', 'A>B\\C'],
  ]) {
    const zpl = `^XA^FO20,20${commands}^XZ`;
    assert.deepEqual(await scan(fillIn(zpl, { v: value })), [printed], `${commands} ${value}`);
    assert.deepEqual(dataIn(fillIn(zpl, { v: value })), [printed], commands);
  }
  for (const value of ['AC\\DC', '\\\\srv\\temp', 'R\\&D', 'a\\-b', 'a<b>c', '<<>']) {
    for (const block of ['^FB500,3', '^TBN,500,90', '^FH\\^FB500,3', '']) {
      if (block.startsWith('^TB') && value.includes('\\&')) continue; // it has no code for these characters
      const field = `^FO20,20^A0N,30${block}^FD{{v}}^FS`;
      assert.deepEqual(dataIn(fillIn(`^XA${field}^XZ`, { v: value })), [value], `${block} ${value}`);
    }
  }
  const lines = { v: 'a\\b\nc' };
  assert.equal(fillIn('^FB90,2^FD{{v}} \\& {{w}}^FS', lines), '^FB90,2^FDa\\\\b\\&c \\& {{w}}^FS');
  const angles = { open: '<', close: '>' };
  assert.equal(fillIn('^BCN,60^FD<a><b>^FS', { a: '1>' }, angles), '^BCN,60^FD1>0<b>^FS');
});

test('a stored format gets values that its barcodes and text boxes print as they are', async () => {
  const own = new VirtualPrinter({ ...defaults });
  const labels = [];
  own.on('label', (label) => labels.push(label));
  // The text with the number of the barcode gets the same data
  const zpl = '^XA^DFR:V.ZPL^FS^FO20,300^A0N,30^FN1^FS^FO20,20^BY2^BCN,60^FN1^FS^FO20,200^A0N,30^FB500,2^FN2^FS^XZ';
  const values = { '^FN1': 'A>B', '^FN2': 'C:\\temp' };
  await own.receive(printable(zpl, [values]));
  assert.deepEqual((await readLabel(labels[0].image, [])).barcodes[0].data, 'A>B');
  assert.deepEqual(dataIn(labels[0].zpl).slice(1), ['A>B', 'C:\\temp']);
  const { fields } = parse(zpl)[0];
  assert.match(previewOf(fields[0], values), /\^FDA>0B\^FS/); // as it is printed
  assert.match(previewOf(fields[1], values), /\^FDA>0B\^FS/);

  // Data in the ZPL itself can have codes
  const [, second] = fieldsOf('^XA^FO9,9^FN1^FD>;12^FS^FO9,90^BCN,60^FN1^FS^XZ');
  assert.match(previewOf(second, {}), /\^FD>;12\^FS/);
});

test('values of a stored format are read as they are typed, and shown as they are printed', async () => {
  const sent = async (zpl, values) => {
    const own = new VirtualPrinter({ ...defaults });
    const labels = [];
    own.on('label', (label) => labels.push(label));
    await own.receive(printable(zpl, [values]));
    return labels[0];
  };
  const qr = '^XA^DFR:Q.ZPL^FS^FO20,20^BQN,2,5^FN1^FS^XZ';
  for (const value of ['Ma, Boston', 'MA,abc', 'QA,x', 'a,b', 'HM,A', 'M,N12']) {
    const { image } = await sent(qr, { '^FN1': value });
    assert.deepEqual(
      (await readLabel(image, [])).barcodes.map(({ data }) => data),
      [value]
    );
  }
  // All fields of a number get the same data, also on the canvas and in the check
  const both = '^XA^DFR:T.ZPL^FS^FO20,20^BQN,2,5^FN1^FS^FO20,250^A0N,30^FN1^FS^XZ';
  const values = { '^FN1': 'ABC-123' };
  const printed = dataIn((await sent(both, values)).zpl).at(-1);
  assert.equal(printed, 'QA,ABC-123');
  assert.deepEqual(dataIn(previewOf(parse(both)[0].fields[1], values)), [printed]);
  assert.deepEqual(dataIn(previewOfLabel(both, 0, values)).slice(1), [printed]);
  assert.deepEqual(dataIn(checkable(both, values).text).slice(1), [printed]);
});

test('formats that recall each other many times are read in no time', () => {
  const twice = (i) => `^XA^DFR:F${i + 1}^FS^XFR:F${i}^FS^XFR:F${i}^FS^XZ`;
  const zpl = `^XA^DFR:F0^FS^CF0,40^FO9,9^FDa^FS^XZ${Array.from({ length: 40 }, (_, i) => twice(i)).join('')}`;
  const started = performance.now();
  const many = `^XA${'^XFR:F9^FS'.repeat(300)}^XZ`.repeat(5);
  assert.equal(parse(`${zpl}^XA^XFR:F40^FS^XZ${many}`).length, 47);
  assert.ok(performance.now() - started < 5000);
  const labels = parse(`${zpl.split('^XA').slice(0, 5).join('^XA')}^XA^XFR:F3^FS^FO9,99^FDb^FS^XZ`);
  assert.deepEqual(labels.at(-1).fields[1].settings.CF.slice(0, 2), ['0', 40]);
});

test('a field prints the same when it is filled in later, and when it no longer is', async () => {
  for (const commands of [
    '^BY2^B7N,6^FDC:\\\\new\\&b^FS',
    '^BY2^BCN,60^FDa>0b^FS',
    '^A0N,30^FB500,3^FDa\\\\b\\&c^FS',
    '^A0N,30^TBN,500,90^FDa<<>b^FS',
    '^BY2^BXN,6,200^FDa\\b^FS',
    '^BY2^BXN,6,200,,,,_^FDa__1b^FS',
  ]) {
    const [zpl, field] = only(commands);
    const { value, hasCodes } = edit.readValue(field);
    assert.equal(hasCodes, false, commands);
    const open = edit.toSlot(zpl, field, 1);
    const [slot] = fieldsOf(open);
    const before = await render(zpl, defaults);
    assert.deepEqual(await render(previewOf(slot, { '^FN1': value }), defaults), before, commands);
    assert.deepEqual(await render(edit.fromSlot(open, slot, value), defaults), before, commands);
  }
  // The start code only says how the same data is written
  assert.deepEqual(edit.readValue(only('^BCN,60^FD>;123456^FS')[1]), { value: '123456', hasCodes: false });
  for (const commands of ['^BCN,60^FD>;>80112^FS', '^BXN,6,200,,,,_^FD_1011^FS', '^TBN,90,90^FDa<b>^FS'])
    assert.ok(edit.readValue(only(commands)[1]).hasCodes, commands);
  // Names of variables are no codes
  const delimiters = { open: '<', close: '>' };
  const [named, field] = only('^BCN,60^FD<sku>-<x>^FS');
  const open = edit.toSlot(named, field, 1);
  const { value } = edit.readValue(field, delimiters);
  assert.equal(edit.fromSlot(open, fieldsOf(open)[0], value, delimiters), named);

  // A PDF417 has codes that other barcodes would print
  const zpl = '^XA^DFR:A.ZPL^FS^FO9,9^B7N,6^FN1^FS^FO9,200^BXN,5,200^FN1^FS^XZ';
  assert.match(recall(parse(zpl)[0], { '^FN1': 'a\\b' }), /\^FDa\\b\^FS/);
});

test('a field with ^FE is drawn with the data of the fields before it', async () => {
  const zpl = '^XA^FO9,9^FN1^FDab^FS^FO9,50^FN2^FH^FDX_5E^FS^FE#^FO50,150^BY2^BCN,60^FD#1#-#2#^FS^FO9,90^FD#1#^FS^XZ';
  const pieces = await printer.draw(
    fieldsOf(zpl).map((field) => field.zpl),
    PAPER
  );
  assert.deepEqual(pieces[2], await print('^XA^FO50,150^BY2^BCN,60^FH^FDab-X_5E^FS^XZ'));
  assert.deepEqual(pieces[0], await print('^XA^FO9,9^FDab^FS^XZ'));
  assert.deepEqual(pieces[3], await print('^XA^FO9,90^FD#1#^FS^XZ')); // it only counts for one field
  // A numbered field that it does not use is not drawn with it
  const [, , piece] = fieldsOf('^XA^FN1^FDab^FS^FN2^FDcd^FS^FO9,50^FE#^FD#1#^FS^XZ');
  assert.deepEqual(await printer.draw([piece.zpl], PAPER), [await print('^XA^FO9,50^FDab^FS^XZ')]);
});

test('names of variables are not read or written as codes of ^FH', () => {
  const [zpl, field] = only('^FH^FD{{lot_20}}_5E^FS');
  assert.equal(edit.readContent(field), '{{lot_20}}^');
  assert.equal(inner(edit.writeContent(zpl, field, '{{lot_20}}~_')), '^FH^FD{{lot_20}}_7E_5F^FS');
  const dollar = { open: '$', close: '$' };
  const [other, own] = only('^FDa^FS');
  assert.equal(inner(edit.writeContent(other, own, '$a_1$^', { delimiters: dollar })), '^FH^FD$a_1$_5E^FS');
});

test('values of ^FN are printed as they are, with any ^FH in the format', async () => {
  const value = 'A_5E^\\5E';
  for (const hex of ['', '^FH', '^FH\\']) {
    const zpl = `^XA^DFR:A.ZPL^FS^FO20,20${hex}^A0N,30^FN1^FS^XZ`;
    const own = new VirtualPrinter({ ...defaults });
    const printed = [];
    own.on('label', ({ zpl: source }) => printed.push(...dataIn(source)));
    await own.receive(printable(zpl, [{ '^FN1': value }]));
    assert.deepEqual(printed, [value], hex);
    assert.deepEqual(dataIn(checkable(zpl, { '^FN1': value }).text), [value]);
    assert.deepEqual(dataIn(previewOf(fieldsOf(zpl)[0], { '^FN1': value })), [value]);
  }
  // Data in the same label can have codes of its own
  const [field] = fieldsOf('^XA^FO9,9^FN1^FS^FN1^FH^FDa_5Eb^FS^XZ');
  assert.deepEqual(dataIn(previewOf(field, {})), ['a^b']);
});

const SETTINGS = {
  FW: ['^FWR', '^FWN'],
  CF: ['^CF0,50', '^CFD,20'],
  BY: ['^BY3,2,40', '^BY1'],
  LR: ['^LRY', '^LRN'],
  MU: ['^MUM', '^MUD'],
  LH: ['^LH30,40', '^LH0,0'],
  'MU and CF': ['^MUM^CF0,6', '^CF0,3^MUD'],
};

test('copies and reordered fields look as before, wherever settings stand', async () => {
  const barcode = '^BCN,,N^FD12^FS';
  for (const [name, [on, off]] of Object.entries(SETTINGS)) {
    // In a unit of mm, all of this is still on the label
    for (const commands of [
      `^FO5,5^FDab^FS${on}^FO30,30^FDcd^FS${off}^FO60,5^FDef^FS`,
      `${on}^FO5,5^FDab^FS${off}^FO30,30^FDcd^FS^FO60,5^FDef^FS`,
      `^FO5,5^FDab^FS^FO30,30${on}^FDcd^FS^FO60,5^FDef^FS${off}`,
      `${on}^FO5,5${barcode}${off}^FO30,30^FDcd^FS${on}^FO60,5${barcode}`,
      `^FO5,5${barcode}${on}^FO30,30${off}${barcode}^FO60,5${barcode}`,
      `^FO5,5^GB9,9,1${on}^FO30,30^GB20,9,1${off}^FO60,5^FDef`,
    ]) {
      const zpl = `^XA${commands}^XZ`;
      const [label] = parse(zpl);
      const look = (fields) =>
        Promise.all(
          fields.map(async (field) => [field.isReversed, field.x, field.y, await print(field.zpl), field.kind])
        );
      const before = await look(label.fields);
      const whole = await print(zpl);
      const about = `${name}: ${commands}`;
      assert.equal(before.length, 3, about);
      for (const index of [0, 1]) {
        const swapped = edit.reorderField(zpl, label, label.fields[index], 1);
        const expected = [...before];
        expected.splice(index, 2, before[index + 1], before[index]);
        assert.deepEqual(await look(fieldsOf(swapped)), expected, `${about} -> ${swapped}`);
        // Two reversed fields on nothing are black, and only a field with ^FS is always printed
        if (commands.endsWith('^FS') || commands.endsWith(off)) assert.deepEqual(await print(swapped), whole, about);
        const back = edit.reorderField(zpl, label, label.fields[index + 1], -1);
        assert.equal(back, swapped);
      }
      const pasted = edit.pasteFields(zpl, label, label.fields.map(edit.copyField), { dx: 0, dy: 0 });
      const [{ fields, settings }] = parse(pasted);
      assert.deepEqual(await look(fields), [...before, ...before], `${about} -> ${pasted}`);
      assert.deepEqual(settings, label.settings); // for what is added next, and for the label after it
    }
  }
});

test('copies only take along settings that differ', () => {
  const zpl = '^XA^CF0,60^LRY^FO1,1^FDa^FS^FO9,9^GB9,9,9^FS^XZ';
  const [label] = parse(zpl);
  const copies = label.fields.map(edit.copyField);
  assert.deepEqual(copies, ['^CF0,60^LRY^FO1,1^FDa^FS', '^LRY^FO9,9^GB9,9,9^FS']);
  const paste = (into) => inner(edit.pasteFields(into, parse(into)[0], copies, { dx: 1, dy: 2 }));
  assert.equal(paste(zpl), `${inner(zpl)}\n^FO2,3^FDa^FS\n^FO10,11^GB9,9,9^FS\n`);
  assert.equal(paste('^XA^XZ'), '\n^CF0,60^LRY^FO2,3^FDa^FS\n^FO10,11^GB9,9,9^FS^CFA,9^LRN\n');
});

test('lengths are read and written in the unit of the label', async () => {
  // [commands with lengths in mm, the property, its value in dots, a new value, the commands after it]
  for (const [commands, id, dots, next, expected] of [
    ['^A0N,8^FDa^FS', 'fontHeight', 64, 72, '^A0N,9^FDa^FS'],
    ['^A0N,8,4^FDa^FS', 'fontWidth', 32, 20, '^A0N,8,2.5^FDa^FS'],
    ['^A@N,8,4,E:A.TTF^FDa^FS', 'fontHeight', 64, 72, '^A@N,9,4,E:A.TTF^FDa^FS'],
    ['^CF0,8^FDa^FS', 'fontHeight', 64, 72, '^CF0,8^A0N,9^FDa^FS'],
    ['^FB30,2^FDa^FS', 'blockWidth', 240, 260, '^FB32.5,2^FDa^FS'],
    ['^TBN,30,5^FDa^FS', 'blockHeight', 40, 48, '^TBN,30,6^FDa^FS'],
    ['^BCN,10^FDa^FS', 'barHeight', 80, 88, '^BCN,11^FDa^FS'],
    ['^BY0.25,3,5^BCN^FDa^FS', 'barHeight', 40, 48, '^BY0.25,3,5^BCN,6^FDa^FS'],
    ['^BY0.25^BCN^FDa^FS', 'moduleWidth', 2, 4, '^BY0.25^BY0.5^BCN^FDa^FS'],
    ['^BXN,.5,200^FDa^FS', 'module', 4, 8, '^BXN,1,200^FDa^FS'],
    ['^BQN,2,5^FDQA,a^FS', 'module', 5, 6, '^BQN,2,6^FDQA,a^FS'],
    ['^B7N,1,3^FDa^FS', 'barHeight', 8, 16, '^B7N,2,3^FDa^FS'],
    ['^GSN,8,8^FDA^FS', 'height', 64, 72, '^GSN,9,8^FDA^FS'],
    ['^GB20,10,.5^FS', 'thickness', 4, 8, '^GB20,10,1^FS'],
    ['^GC10,1^FS', 'width', 80, 88, '^GC11,1^FS'],
    ['^GD10,5,1^FS', 'height', 40, 48, '^GD10,6,1^FS'],
    ['^FO2,3^GB9,9^FS', 'x', 16, 24, '^FO3,3^GB9,9^FS'],
  ]) {
    const [, field] = only(`^MUM${commands}`);
    assert.equal(property(field, id).get(field), dots, commands);
    assert.equal(change(`^MUM${commands}`, id, next), `^MUM${expected}`);
  }
  assert.equal(change('^MUI^FO1,1^A0N,1^FDa^FS', 'fontHeight', 406), '^MUI^FO1,1^A0N,2^FDa^FS');
  assert.equal(change('^MUM^FO1,1^FDa^FS', 'block', true, { width: 100 }), '^MUM^FO1,1^FB12.5,2,0,L^FDa^FS');
  const [inches] = parse('^XA^MUI^PW4^LL2^XZ', { density: 8 });
  assert.deepEqual([inches.width, inches.length], [812, 406]);
  const wide = edit.setLabelCommand('^XA^MUM^PW50^XZ', parse('^XA^MUM^PW50^XZ')[0], 'PW', 800);
  assert.equal(wide, '^XA^MUM^PW100^XZ');

  // The unit counts from its command on
  const [, inside] = only('^FO40,40^MUM^GB20,10,1^FS');
  assert.deepEqual([inside.x, property(inside, 'width').get(inside)], [40, 160]);

  const zpl = '^XA^MUM^FO5,5^A0N,8^FDmm^FS^XZ';
  const added = edit.addField(zpl, parse(zpl)[0], '^A0N,40^FDText^FS', { x: 36, y: 40 });
  assert.equal(added, zpl.replace('^XZ', '\n^MUD^FO36,40^A0N,40^FDText^FS^MUM\n^XZ'));
});

test('a new field is where it was put, with any label home', () => {
  const placesOf = (zpl, at) => {
    const next = edit.addField(zpl, parse(zpl).at(-1), '^GB9,9^FS', at);
    const label = parse(next).at(-1);
    return [label.fields.at(-1).tokens.find(({ code }) => code === 'FO').parameters, label.settings.MU[0]];
  };
  assert.deepEqual(placesOf('^XA^LH30,20^XZ', { x: 40, y: 50 }), ['10,30', 'D']);
  assert.deepEqual(placesOf('^XA^LH30,20^XZ', { x: 5, y: 50 }), ['0,30', 'D']); // never outside of the label
  assert.deepEqual(placesOf('^XA^LH30,20^XZ^XA^XZ', { x: 40, y: 50 }), ['10,30', 'D']);
  assert.deepEqual(placesOf('^XA^MUM^LH5,5^XZ', { x: 50, y: 60 }), ['10,20', 'M']);
});

test('a new field is on the label with any justification of ^FW', async () => {
  for (const setting of ['^FWN,1', '^FWN,2', '^FWR,1', '^FWN,0', '']) {
    for (const commands of ['^A0N,40^FDText^FS', '^GB50,20,20^FS', '^BCN,40,N^FD1^FS', '^BQN,2,3^FDQA,1^FS']) {
      const zpl = `^XA${setting}^XZ`;
      const added = await print(edit.addField(zpl, parse(zpl)[0], commands, { x: 20, y: 30 }));
      assert.deepEqual(added, await print(`^XA^FO20,30${commands}^XZ`), setting + commands);
    }
  }
});

test('any number of dots can be written in any unit', () => {
  for (const density of [6, 8, 12, 24]) {
    for (const unit of [1, density, density * 25.4]) {
      for (let dots = 0; dots < 2000; dots++) {
        const value = inUnit(dots, unit);
        assert.equal(Math.round(value * unit), dots, `${value} x ${unit}`);
        if (dots < 100) assert.equal(Math.ceil(value * unit - 1e-6) + 0, dots, `${value} x ${unit}`);
      }
    }
  }
  assert.deepEqual([inUnit(203, 203.2), inUnit(102, 203.2), inUnit(20, 8), inUnit(5, 12)], [1, 0.5019, 2.5, 0.4166]);
});

test('handles and other kinds of barcodes keep the unit of the label', async () => {
  for (const [commands, handle, dx, dy, expected] of [
    ['^FO1,1^GB20,10,1^FS', 'se', 8, 16, '^FO1,1^GB21,12,1^FS'],
    ['^FO1,1^GC10,1^FS', 'se', 8, 0, '^FO1,1^GC11,1^FS'],
    ['^FO1,1^BCN,10,N^FD12^FS', 's', 0, 8, '^FO1,1^BCN,11,N^FD12^FS'],
    ['^FO1,1^BCN,10,N^FD12^FS', 'e', 114, 0, '^FO1,1^BY0.5^BCN,10,N^FD12^FS'],
  ]) {
    const [zpl, field] = only(`^MUM${commands}`);
    const drawn = await print(field.zpl);
    assert.equal(inner(resizeField(zpl, [field], field, handle, { dx, dy, drawn })), `^MUM${expected}`);
  }
  for (const code of Object.keys(BARCODES)) {
    const [dots, field] = only('^FO40,40^BCN,80,N^FD12345678^FS');
    const [mm, same] = only('^MUM^FO5,5^BCN,10,N^FD12345678^FS');
    assert.deepEqual(
      await print(edit.changeBarcode(mm, same, code)),
      await print(edit.changeBarcode(dots, field, code)),
      code
    );
  }
});

test('a text without its box has no \\\\&, and a new box finds the lines again', async () => {
  for (const commands of ['^FDone\\&two^FS', '^FH^FDone_5C&\\&t_5Eo^FS', '^FH\\^FDone\\5C&two^FS', '^FDone two^FS']) {
    const [zpl, field] = only(`^FO20,20^A0N,30^FB300,3,0,L${commands}`);
    const off = property(field, 'block').set(zpl, field, false);
    const [plain] = fieldsOf(off);
    assert.doesNotMatch(dataIn(off)[0], /\\|&|\n/);
    assert.equal(property(plain, 'block').get(plain), false);
    assert.ok((await print(off)).height < 40);
    const on = property(plain, 'block').set(off, plain, true, { width: 300 });
    assert.equal(edit.readContent(fieldsOf(on)[0]), edit.readContent(field));
    assert.deepEqual(await printer.check(off), []);
  }
});

test('a text keeps its backslashes with and without its box', async () => {
  for (const [commands, boxed] of [
    ['^FDC:\\temp^FS', '^FDC:\\\\temp^FS'],
    ['^FDone\\two \\ three^FS', '^FDone\\\\two \\\\ three^FS'],
    ['^FH^FDC:_5Ctemp^FS', '^FDC:_5C_5Ctemp^FS'],
  ]) {
    const [zpl, field] = only(`^FO20,20^A0N,30${commands}`);
    const on = property(field, 'block').set(zpl, field, true, { width: 500 });
    assert.ok(on.includes(boxed), on);
    assert.deepEqual(dataIn(on), dataIn(zpl));
    assert.equal((await print(on)).width, (await print(zpl)).width);
    assert.equal(property(field, 'block').set(on, fieldsOf(on)[0], false), zpl);
  }
  // Codes that only a box has go with it
  assert.equal(change('^FO9,9^FB90,2^FDa\\-b\\xc\\^FS', 'block', false), '^FO9,9^FDabxc^FS');
});

test('the error correction of a QR code changes nothing else', () => {
  const read = (commands) => {
    const [, field] = only(commands);
    return [property(field, 'correction').get(field), edit.readContent(field), ...dataIn(commands)];
  };
  for (const [data, content] of [
    ['QA,123456', '123456'],
    ['A,123456', '123456'],
    ['QM,N123456', '123456'],
    ['M,N123456', '123456'],
    ['MM,AABC', 'ABC'],
    ['HM,B0005ab,12', 'ab,12'],
  ]) {
    const commands = `^FO20,20^BQN,2,5^FD${data}^FS`;
    assert.deepEqual(read(commands).slice(1), [content, content], data);
    assert.deepEqual(read(change(commands, 'correction', 'L')), ['L', content, content], data);
    for (const next of ['789', 'XYZ', 'ü, 5^']) {
      const changed = change(commands, 'content', next);
      assert.deepEqual(read(changed).slice(1), [next, next], `${data} ${next}`);
    }
  }
  assert.equal(change('^BQN,2,5^FDQM,N12^FS', 'content', '34'), '^BQN,2,5^FDQM,N34^FS');
});

test('properties write what the command has', async () => {
  const ids = (commands) => propertiesOf(only(commands)[1]).map(({ id }) => id);
  assert.equal(change('^SN0001,5,Y^FS', 'content', '1,000'), '^FH^SN1_2C000,5,Y^FS');
  assert.equal(ids('^BD4^FDtext^FS').includes('rotation'), false);
  assert.equal(ids('^BQN,2,5^FDQA,a^FS').includes('rotation'), false);
  const [zpl, field] = only('^BD4^FDtext^FS');
  assert.equal(inner(edit.changeBarcode(zpl, field, 'BC')), '^BCN,100,Y,N^FDtext^FS');
  const [turned, code] = only('^BCR,50^FDtext^FS');
  assert.equal(inner(edit.changeBarcode(turned, code, 'BQ')), '^BQN,2,5^FDQA,text^FS');
  assert.equal(change('^A@N,40,40^FDtwo^FS', 'fontHeight', 48), '^A@N,48,40^FDtwo^FS');

  const area = '^FO20,20^A0N,30^TBN,200,60^FDsome text here for you^FS';
  assert.equal(change(area, 'rotation', 'R'), area.replace('^TBN', '^TBR'));
  const [text, box] = only(area.replace('^TBN', '^TBR'));
  const drawn = await print(text);
  assert.ok(drawn.height > drawn.width);
  assert.match(resizeField(text, [box], box, 'e', { dx: 10, dy: 0, drawn }), /\^TBR,200,70/);
  assert.match(resizeField(text, [box], box, 's', { dx: 0, dy: 10, drawn }), /\^TBR,210,60/);
});

test('fields that move together keep their distances at the edge', () => {
  const zpl = '^XA^FO2,20^GB5,5^FS^FO62,3^GB5,5^FS^XZ';
  const fields = fieldsOf(zpl);
  const move = (moves) =>
    fieldsOf(
      edit.moveFields(
        zpl,
        moves.map(([dx, dy], i) => ({ field: fields[i], dx, dy }))
      )
    ).map(({ x, y }) => [x, y]);
  assert.deepEqual(
    move([
      [-10, -10],
      [-10, -10],
    ]),
    [
      [0, 17],
      [60, 0],
    ]
  );
  // Aligned, each goes its own way
  assert.deepEqual(
    move([
      [0, 0],
      [-60, 0],
    ]),
    [
      [2, 20],
      [2, 3],
    ]
  );
});

test('a field that moves only gets the coordinate that changes', () => {
  const move = (commands, dx, dy) => {
    const [zpl, field] = only(commands);
    return inner(edit.moveFields(zpl, [{ field, dx, dy }]));
  };
  assert.equal(move('^FO{{x}},20^GB9,9^FS', 0, 1), '^FO{{x}},21^GB9,9^FS');
  assert.equal(move('^FO20,{{y}},1^GB9,9^FS', -1, 0), '^FO19,{{y}},1^GB9,9^FS');
  // It would no longer be where the variable puts it
  assert.equal(move('^FO{{x}},20^GB9,9^FS', 5, 5), '^FO{{x}},25^GB9,9^FS');
  assert.equal(move('^MUM^FO2.51,3^GB9,9^FS', 0, 8), '^MUM^FO2.51,4^GB9,9^FS');
  assert.equal(change('^FO{{x}},20^GB9,9^FS', 'x', 30), '^FO30,20^GB9,9^FS');
  assert.equal(change('^FO{{x}},20^GB9,9^FS', 'y', 30), '^FO{{x}},30^GB9,9^FS');
});

test('the lower handle of a PDF417 follows the pointer', async () => {
  for (const [commands, handle, dx, dy] of [
    ['^FO20,20^BY2^B7N,5,3^FDabcdefg^FS', 's', 0, 22],
    ['^FO20,20^BY2^B7R,5,3^FDabcdefg^FS', 'e', 22, 0],
  ]) {
    const [zpl, field] = only(commands);
    const drawn = await print(zpl);
    const resized = await print(resizeField(zpl, [field], field, handle, { dx, dy, drawn }));
    assert.deepEqual([resized.width - drawn.width, resized.height - drawn.height], [dx, dy]);
  }
  // Without a height of its own, all rows together have that of ^BY
  const [, auto] = only('^BY2,3,100^B7N^FDabcdefg^FS');
  assert.deepEqual([property(auto, 'barHeight').get(auto), handlesOf(auto)], [0, ['e']]);
});

test('an image of a label has what moves or turns all of it', async () => {
  for (const shift of ['^LT40', '^LS-40', '^POI', '^PMY']) {
    const zpl = `^XA^FO20,20${shift}^A0N,40^FD{{name}}^FS^XZ`;
    assert.deepEqual(shiftsOf(parse(zpl)[0]), [shift]);
    const image = await print(previewOfLabel(zpl, 0, { name: 'Hello' }));
    assert.deepEqual(image, await print(zpl.replace('{{name}}', 'Hello')), shift);
    assert.notDeepEqual(image, await print('^XA^FO20,20^A0N,40^FDHello^FS^XZ'));
  }
  assert.deepEqual(shiftsOf(parse('^XA^LT0^LS^PON^PMN^XZ')[0]), []);

  // The second label, with a file and settings from before it, and fields that are filled in later
  const zpl =
    '~DGR:A.GRF,2,1,FFFF\n^XA^CF0,40^FDno^FS^XZ^XA^DFR:B.ZPL^FS^FO8,8^XGR:A.GRF^FS^FO50,50^FN1^FS^FO50,150^FN2"Name"^FS^XZ';
  assert.deepEqual(
    await print(previewOfLabel(zpl, 1, { '^FN1': 'a^b' })),
    await print('^XA^CF0,40^FO8,8^GB8,2^FS^FO50,50^FH^FDa_5Eb^FS^FO50,150^FDName^FS^XZ')
  );
});

test('a label has the settings of those before it, as on the printer', async () => {
  const second = '^XA^FO20,30^A0,20^FDab^FS^FO20,60^FDc^FS^FO20,90^BCN,,N^FD12^FS^XZ';
  const printLast = async (zpl) => {
    const images = [];
    const own = new VirtualPrinter({ ...defaults, width: '3', height: '2' });
    own.on('label', ({ image }) => images.push(image));
    await own.receive(zpl);
    return images.at(-1);
  };
  const plain = await printLast(second);
  for (const command of ['^LH50,40', '^LS-20', '^POI', '^PMY', '^FWR', '^CF0,40', '^BY4', '^MUM^LH5,4^BY,,5', '^MUM']) {
    const first = `^XA${command}^FO1,1^FDx^FS^XZ`;
    const printed = await printLast(first + second);
    assert.deepEqual(await printLast(previewOfLabel(first + second, 1, {})), printed, command);
    assert.equal(printed.equals(plain), command === '^MUM', command);
  }
  const [, turned] = parse(`^XA^LT9^POI^PMY^XZ^XA^PMN^XZ`);
  assert.deepEqual(shiftsOf(turned), ['^LT9', '^POI']);
  const stored = parse(`^XA^LH9,9^XZ^XA^DFR:A^FS^LH50,50^BY5^FN1^FS^XZ${second}`)[2];
  assert.deepEqual(stored.fields[0].settings.LH, [9, 9]);
  assert.doesNotMatch(stored.fields[2].zpl, /BY5/);
});

test('codes of ^FH that have not changed stay as they are written', async () => {
  const write = (commands, change) => {
    const [zpl, field] = only(commands);
    const shown = edit.readContent(field);
    const result = edit.writeContent(zpl, field, change(shown));
    assert.equal(edit.readContent(fieldsOf(result)[0]), change(shown), commands);
    return [shown, inner(result)];
  };
  const add = (text) => `${text}!`;
  for (const [commands, change, shown, expected] of [
    ['^FH^FDCaf_82 5 _D5^FS', add, 'Café 5 ı', '^FH^FDCaf_82 5 _D5!^FS'],
    ['^CI13^FH^FDCaf_82 5 _D5^FS', add, 'Café 5 ı', '^CI13^FH^FDCaf_82 5 _D5!^FS'],
    ['^CI13^FO1,1^BCN,50^FH^FDCaf_82^FS', add, 'Café', '^CI13^FO1,1^BCN,50^FH^FDCaf_82!^FS'],
    ['^FH^FN1^FDCaf_82^FS', add, 'Café', '^FH^FN1^FDCaf_82!^FS'],
    ['^FH^SNCaf_82_2C1,1,Y^FS', add, 'Café,1', '^FH^SNCaf_82_2C1!,1,Y^FS'],
    ['^FH#^FD#82#83#D5^FS', (text) => text.replace('â', '^'), 'éâı', '^FH#^FD#82#5E#D5^FS'],
    ['^CI28^FH^FD_D5_E2_82_AC^FS', add, '\xd5\xe2\x82\xac', '^CI28^FH^FD_D5_E2_82_AC!^FS'],
    [
      '^CI28^FH^FD_C3_A9_5E{{a_b}}_7E^FS',
      (text) => text.replace('}}', '}}c'),
      'é^{{a_b}}~',
      '^CI28^FH^FD_C3_A9_5E{{a_b}}c_7E^FS',
    ],
    // Without ^CI28, each code is a character, except in a barcode
    ['^FH^FD_82x_C3_A9^FS', (text) => text.replace('x', ''), 'éx├®', '^FH^FD_82_C3_A9^FS'],
    ['^FO1,1^BQN,2,4^FH^FDQA,_C3_A9^FS', add, 'é', '^FO1,1^BQN,2,4^FH^FDQA,_C3_A9!^FS'],
    // What would be read in another way together is written anew
    ['^FH^FDa_x41^FS', (text) => text.replace('x', ''), 'a_x41', '^FH^FDa_5F41^FS'],
    ['^FH^FD_82^FS', () => '', 'é', '^FH^FD^FS'],
  ])
    assert.deepEqual(write(commands, change), [shown, expected], commands);
  // The characters are those that are printed
  for (const data of ['_82_8E_D5', '_82_C3_B1', '_E1']) {
    const [, field] = only(`^FO20,20^A0N,50^FH^FD${data}^FS`);
    const plain = `^XA^CI28^FO20,20^A0N,50^FD${edit.readContent(field)}^FS^XZ`;
    assert.deepEqual(await print(field.zpl), await print(plain));
  }
});

test('line breaks stay in 2D codes', async () => {
  const scan = async (zpl) => {
    const own = new VirtualPrinter({ ...defaults });
    const labels = [];
    own.on('label', (label) => labels.push(label));
    await own.receive(zpl);
    const { barcodes } = await readLabel(labels[0].image, fieldsIn(zpl));
    return barcodes.map(({ data }) => data);
  };
  for (const [command, prefix] of [
    ['^BQN,2,4', 'MA,'],
    ['^BXN,5,200', ''],
    ['^B7N,8,5', ''],
    ['^BON,6', ''],
  ]) {
    const [zpl, field] = only(`^FO60,60^BY2${command}^FH^FD${prefix}A_0D_0AB_0AC^FS`);
    assert.equal(edit.readContent(field), 'A\nB\nC');
    const changed = edit.writeContent(zpl, field, 'A\nB\nCX\nY');
    assert.match(changed, /A_0D_0AB_0ACX_0D_0AY\^FS/);
    assert.deepEqual(await scan(changed), ['A\r\nB\nCX\r\nY'], command);
    const filled = fillIn(zpl.replace(/\^FH.*\^FS/, `^FD${prefix}{{x}}^FS`), { x: 'A\nB' });
    assert.deepEqual(await scan(filled), ['A\r\nB'], command);
    const [slot] = fieldsOf(zpl.replace(/\^FH.*\^FS/, '^FN1^FS'));
    assert.deepEqual(await scan(previewOf(slot, { '^FN1': 'A\r\nB' })), ['A\r\nB'], command);
  }
  assert.equal(change('^BCN,50^FDa^FS', 'content', 'b\nc'), '^BCN,50^FDb c^FS');
});

test('the error correction of a QR code stays when it is filled in later', async () => {
  const data = '12345678901234567890';
  for (const level of ['H', 'Q', 'M', 'L']) {
    const commands = `^FO20,20^BQN,2,4^FD${level}A,${data}^FS`;
    const slot = change(commands, 'slot', true, { fields: [] });
    const parameter = level === 'Q' ? '' : `,${level}`;
    assert.equal(slot, `^FO20,20^BQN,2,4${parameter}^FN1^FS`);
    const [zpl, field] = only(slot);
    assert.deepEqual(await print(previewOf(field, { '^FN1': data })), await print(`^XA${commands}^XZ`), level);
    const stored = edit.setFormat(zpl, parse(zpl)[0], 'R:A.ZPL');
    assert.match(printable(stored, [{ '^FN1': data }]), new RegExp(`\\^FN1\\^FD${level}A,${data}\\^FS`));
    const back = change(slot, 'slot', false, { content: data });
    assert.equal(back, commands.replace('^BQN,2,4', `^BQN,2,4${parameter}`));
    // Once more, with another level
    const other = change(back, 'correction', 'Q');
    assert.match(change(change(other, 'slot', true, { fields: [] }), 'slot', false, { content: data }), /\^FDQA,/);
  }
  assert.equal(property(only('^BQN,2,4,h^FN1^FS')[1], 'correction'), undefined);
  assert.equal(change('^BQN,2,4,H^FDA,1^FS', 'content', '2'), '^BQN,2,4,H^FDA,2^FS');
});

const FORMAT = '^XA^DFR:SHIP.ZPL^FS^PW400^LL300^POI^FO20,20^A0N,40^FN1"Name"^FS^FO20,90^BCN,60^FN2^FS^XZ\n';

test('a label that recalls a stored format is drawn as it is printed', async () => {
  const filled = '^XA^FO20,20^A0N,40^FDAlex^FS^FO20,90^BCN,60^FD123^FS^XZ';
  const values = '^FN1^FDAlex^FS^FN2^FD123^FS';
  const draw = async (zpl, on = printer) => {
    const label = parse(zpl).at(-1);
    const pieces = await on.draw(
      label.fields.map((field) => previewOf(field, {})),
      PAPER
    );
    return { label, pieces };
  };

  // From the same ZPL, before the first print
  const { label, pieces } = await draw(`${FORMAT}^XA^XFSHIP^FS${values}^XZ`);
  assert.deepEqual(pieces, [await print(filled), null, null]);
  assert.deepEqual([label.width, label.length], [400, 300]);
  assert.deepEqual(shiftsOf(label), ['^POI']);
  assert.deepEqual(
    label.fields.map(({ valueOf, isFixed }) => [valueOf, isFixed]),
    [
      [null, true],
      [0, true],
      [0, true],
    ]
  );
  const image = await print(previewOfLabel(`${FORMAT}^XA^XFSHIP^FS${values}^XZ`, 1, {}));
  assert.deepEqual(image, await print(filled.replace('^XA', '^XA^PW400^LL300^POI')));

  // Only on the printer, and nowhere
  const own = new VirtualPrinter({ ...defaults });
  const recalls = `^XA^XFR:SHIP.ZPL^FS${values}^XZ`;
  assert.match((await draw(recalls, own)).pieces[0].error, /SHIP\.ZPL is not stored/);
  await own.receive(FORMAT.replace('^PW400^LL300^POI', ''));
  assert.deepEqual((await draw(recalls, own)).pieces[0], pieces[0]);

  // Several, and one inside another
  const other = '^XA^DFR:B.ZPL^FS^FO20,250^A0N,40^FN3^FS^XZ';
  const both = (await draw(`${FORMAT}${other}^XA^XFSHIP^FS^XFB^FS${values}^FN3^FDthree^FS^XZ`)).pieces;
  const three = await print('^XA^FO20,250^A0N,40^FDthree^FS^XZ');
  assert.deepEqual(both, [pieces[0], three, null, null, null]);
  const outer = `${FORMAT}^XA^DFR:OUTER.ZPL^FS^XFSHIP^FS^XZ`;
  assert.deepEqual((await draw(`${outer}^XA^XFOUTER^FS${values}^XZ`)).pieces[0], pieces[0]);
});

test('the values for a stored format can be changed, and nothing else', () => {
  const zpl = `${FORMAT}^XA^XFSHIP^FS^FN1^FDAlex^FS^FN7^FDx^FS^XZ`;
  const [, { fields }] = parse(zpl);
  const [recalls, value] = fields;
  assert.equal(describeField(recalls, ''), 'Format SHIP');
  assert.deepEqual(
    propertiesOf(recalls).map(({ label, get }) => [label, get(recalls)]),
    [
      ['Name (^FN1)', 'Alex'],
      ['Field 7 (^FN7)', 'x'],
    ]
  );
  assert.equal(propertiesOf(recalls)[0].set(zpl, recalls, 'Kim'), zpl.replace('Alex', 'Kim'));
  assert.equal(property(value, 'content').set(zpl, value, 'Kim'), zpl.replace('Alex', 'Kim'));
  assert.deepEqual([...handlesOf(recalls), ...handlesOf(value)], []);
  const moves = fields.map((field) => ({ field, dx: 5, dy: 5 }));
  assert.equal(edit.moveFields(zpl, moves), zpl);
});

test('^LT and ^JM stay for the labels after them in a design too', () => {
  const second = '^XA^FO20,30^A0,20^FDab^FS^XZ';
  const [, label] = parse(`^XA^LT9^JMB^FO1,1^FDx^FS^XZ${second}`);
  assert.deepEqual(shiftsOf(label), ['^LT9', '^JMB']);
  assert.deepEqual(shiftsOf(parse(`^XA^LT9^JMB^XZ^XA^LT0^JMA^FO1,1^FDx^FS^XZ`)[1]), []);
  assert.match(previewOfLabel(`^XA^LT9^JMB^FO1,1^FDx^FS^XZ${second}`, 1, {}), /^\^XA\^LT9\^JMB/);
});

test('a strict table refuses what would lose a value, and others stay as they were', () => {
  const strict = (csv) => parseCsv(csv, { isStrict: true });
  for (const [csv, problem] of [
    ['id,name\n1,Bob\n2,"May\n3,Jill', /^row 2: a quote is not closed/],
    ['id,name\n1,May,discarded', /^row 1: it has 3 values for 2 columns/],
    ['id,name\n1,Bob\n2,"May\n3,"Jill"', /^row 2: there is "J" after the end/],
    ['id,"name\n1,Bob', /^the names of the columns: a quote/],
    ['id,name\n\n,\n2,"May', /^row 2: /],
  ]) {
    assert.throws(
      () => strict(csv),
      (err) => err instanceof CsvError && problem.test(err.message)
    );
    assert.ok(parseCsv(csv).columns.length);
  }
  const { rows } = strict('id,note\r\n1,"a ""b"", c\r\nd" \r\n\r\n2, x ,\r\n3\r\n,\r\n4," y "\r\n,\r\n');
  assert.deepEqual(rows, [
    ['1', 'a "b", c\r\nd'],
    ['2', 'x'],
    ['3', ''],
    ['', ''],
    ['4', ' y '],
  ]);
});

test('a value is printed as it is in subset C of Code 128, and with the escape character of Data Matrix', () => {
  for (const [data, n, filled] of [
    ['>;{{n}}', '1234', '>;1234'],
    ['>;{{n}}', '12345', '>;1234>65'],
    ['>;{{n}}', 'AB', '>:AB'],
    ['>;{{n}}', '>', '>:>0'],
    ['>;{{n}}', '12 34', '>:12 34'], // subset C leaves out the space
    ['>;0{{n}}', '123', '>;0123'],
    ['>;{{n}}99', '123', '>:12399'],
    ['>;12{{n}}>6X', '345', '>:12345X'],
    ['>:AB>5{{n}}', '345', '>:AB>534>65'],
    ['>:AB>5{{n}}>7{{n}}', '3', '>:AB3>73'],
    ['>:AB>5{{n}}>6X', '345', '>:AB345X'],
    ['>901>5{{n}}', 'CD', '>901>6CD'],
    ['>:{{n}}', '12345', '>:12345'],
    ['{{n}}', '12345', '12345'],
    ['>;{{other}}{{n}}', '123', '>;{{other}}123'],
  ]) {
    assert.equal(fillIn(`^BCN,80^FD${data}^FS`, { n }), `^BCN,80^FD${filled}^FS`, data);
  }
  assert.equal(fillIn('^BCN,80,,,,A^FD{{n}}^FS', { n: '>;123' }), '^BCN,80,,,,A^FD>;123^FS');
  assert.equal(fillIn('^BCN,80^FD>;{{n}}^FS', { n: 'A^_' }), '^BCN,80^FH^FD>:A_5E_5F^FS');
  assert.equal(fillIn('^BXN,5,200,,,,_^FD_1{{n}}^FS', { n: 'A_1' }), '^BXN,5,200,,,,_^FD_1A__1^FS');
  assert.equal(fillIn('^BXN,5,200,,,,$^FD{{n}}^FS', { n: 'A$1' }), '^BXN,5,200,,,,$^FDA$$1^FS');
  const sscc = (n) => `^BCN,80,,,,D^FD>;>8(00)${n}^FS`;
  assert.equal(fillIn(sscc('{{n}}'), { n: '340123450000010010' }), sscc('340123450000010010'));
  assert.equal(fillIn('^BXN,5,200^FD{{n}}^FS', { n: 'A_1' }), '^BXN,5,200^FDA_1^FS');
});
