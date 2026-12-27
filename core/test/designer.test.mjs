import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { BARCODES } from '../designer/barcodes.mjs';
import { matchColumns, parseCsv } from '../designer/csv.mjs';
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
import { describeField, fillIn, fillInWithOffsets, parse, tokenize, variablesOf } from '../designer/parse.mjs';
import { handlesOf, propertiesOf, resizeField } from '../designer/properties.mjs';
import {
  checkable,
  formatOf,
  nextSlot,
  previewOf,
  printable,
  recall,
  slotsOf,
  toFormatPath,
} from '../designer/slots.mjs';
import { describeLabelSize, labelSizeDots } from '../label-size.mjs';

const require = createRequire(import.meta.url);
const { VirtualPrinter, defaults } = require('../index.js');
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
  const labels = parse('^XA^PW400^LL200^MUM^FO2,3^FDa^FO4,5^FDb^XZ\n^XA^FT9,9^FDc', { density: 8 });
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
  assert.equal(fillIn(zpl, { name: 'A^B' }), '^FDA B {{order.id}} A B^FS');
});

test('changes leave the rest of the ZPL as it is', () => {
  const fields = fieldsOf(LABEL);
  const [first, second, third] = fields;
  const moved = edit.moveFields(LABEL, [
    { field: first, dx: 1, dy: -50 },
    { field: third, dx: 2, dy: 2 },
  ]);
  assert.equal(moved, LABEL.replace('^FO10,20', '^FO11,0').replace('^FO7,8', '^FO9,10'));
  assert.equal(edit.removeFields(LABEL, fields, [second]), LABEL.replace('^FO5,6^BCN,50^FDtwo^FS\n', ''));
  assert.deepEqual(fieldsOf(edit.reorderField(LABEL, fields, first, 1)).map(edit.readContent), ['two', 'one', 'three']);
  assert.equal(edit.reorderField(LABEL, fields, first, -1), LABEL);
  const added = edit.addFields(LABEL, parse(LABEL)[0], ['^FO1,1^FDx^FS']);
  assert.equal(added, LABEL.replace('^XZ', '^FO1,1^FDx^FS\n^XZ'));
  assert.equal(edit.copyField(second), '^BY3^FO5,6^BCN,50^FDtwo^FS');
});

test('settings that other fields rely on stay', () => {
  const zpl = '^XA^FO1,1^BY4^CF0,40^BCN,9^FDa^FS^FO2,2^BCN,9^FDb^FS^XZ';
  const fields = fieldsOf(zpl);
  assert.equal(edit.removeFields(zpl, fields, [fields[0]]), '^XA^BY4^CF0,40^FO2,2^BCN,9^FDb^FS^XZ');
  assert.equal(edit.removeFields(zpl, fields, fields), '^XA^XZ');
  const own = edit.setBarcodeSize(LABEL, fieldsOf(LABEL), fieldsOf(LABEL)[0], { width: 2, height: 70 });
  assert.equal(own, LABEL.replace('^BCN,50^FDone', '^BY2^BCN,70^FDone').replace('^BCN,50^FDtwo', '^BY3^BCN,50^FDtwo'));
});

test('label settings', () => {
  const set = (zpl, code, value) => edit.setLabelCommand(zpl, parse(zpl)[0], code, value);
  assert.equal(set('^XA^FDx^FS^XZ', 'PW', 300), '^XA\n^PW300^FDx^FS^XZ');
  assert.equal(set('^XA^LL100,Y^XZ', 'LL', 300), '^XA^LL300,Y^XZ');
  assert.equal(set('^XA^PQ3^XZ', 'PQ', null), '^XA^XZ');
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
  assert.equal(write('^BQN,2,3^FDHM,a^FS', 'b'), '^BQN,2,3^FDHM,b^FS');
  assert.equal(write('^SN1,1,Y^FS', '7'), '^SN7,1,Y^FS');
  assert.equal(edit.readContent(only('^FH^FD_C3_A9_5e^FS')[1]), 'é^');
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
  // 78 because this T is drawn one dot higher, see avoidStripes() in render.js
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
  assert.equal(recall(label, { '^FN1': 'a^b' }), '^XA^CI28\n^XFR:A.ZPL^FS\n^FN1^FDa b^FS\n^XZ');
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
