import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canvasLayout, dragElement, drawElement } from '../designer/canvas.mjs';
import { PROPERTIES, readProperty, writeProperty } from '../designer/properties.mjs';
import * as template from '../designer/template.mjs';

const { BARCODE_TYPES, createElement, exportTemplate, generateZpl, importTemplate, labelSizeMm } = template;
const SETTINGS = { width: '50', height: '25', unit: '3', density: '8' };

const zplOf = (...elements) => generateZpl(elements, SETTINGS).split('\n').slice(3, -1).join('\n');
const barcode = (barcodeType, props) =>
  zplOf(createElement('barcode', { x: 1, y: 2, barcodeType, content: '123', ...props }));

test('a design becomes ZPL in the dots of the printer', () => {
  const text = createElement('text', {
    x: 1,
    y: 2,
    content: 'Hi',
    fontFamily: 'A',
    fontSize: [2, 3],
    orientation: 'Rotated90',
  });
  const box = createElement('box', { x: 0, y: 0, size: [10, 5], thickness: 0.01, color: 'White' });
  assert.equal(
    generateZpl([text, box], SETTINGS),
    '^XA\n^PW400\n^LL200\n^FO8,16^AAR,24,16^FDHi^FS\n^FO0,0^GB80,40,1,W^FS\n^XZ'
  );
});

test('every barcode type has its own command', () => {
  const props = { size: [1, 10], widthRatio: 0.25, magnificationFactor: 4, showHumanReadableText: true };
  assert.deepEqual(Object.fromEntries(BARCODE_TYPES.map((type) => [type, barcode(type, props)])), {
    Code128: '^FO8,16^BY2^BCN,80,Y,N,N,N^FD123^FS',
    Code39: '^FO8,16^BY2^B3N,N,80,Y,N^FD123^FS',
    Code93: '^FO8,16^BY2^BAN,80,Y,N^FD123^FS',
    EAN13: '^FO8,16^BY2^BEN,80,Y,N^FD123^FS',
    EAN8: '^FO8,16^BY2^B8N,80,Y,N^FD123^FS',
    UPCA: '^FO8,16^BY2^BUN,80,Y,N^FD123^FS',
    UPCE: '^FO8,16^BY2^B9N,80,Y,N^FD123^FS',
    Interleaved2of5: '^FO8,16^BY2^B2N,80,Y,N^FD123^FS',
    QRCode: '^FO8,16^BQN,2,4^FDHA,123^FS',
    DataMatrix: '^FO8,16^BXN,4,200^FD123^FS',
    PDF417: '^FO8,16^BY2^B7N,80,0,0,0,N^FD123^FS',
    Codabar: '^FO8,16^BY2^BKN,N,80,Y,N,A,A^FD123^FS',
    MSI: '^FO8,16^BY2^BMN,B,80,Y,N^FD123^FS',
    Postnet: '^FO8,16^BY2^BZN,80,Y,N,0^FD123^FS',
    Planet: '^FO8,16^BY2^BZN,80,Y,N,1^FD123^FS',
    USPS4CB: '^FO8,16^BY2^BZN,80,Y,N,3^FD123^FS',
  });
});

test('barcode options that are part of the data or the command', () => {
  assert.match(barcode('Code128', { barcodeMode: 'ModeC' }), /,N,N\^FD>;123\^FS$/);
  assert.match(barcode('Code128', { barcodeMode: 'ModeD' }), /,N,D\^FD123\^FS$/);
  assert.match(barcode('Codabar', { content: 'b123c' }), /,B,C\^FD123\^FS$/);
  assert.match(barcode('QRCode', { errorCorrectionLevel: 'L' }), /\^FDLA,123\^FS$/);
});

test('variables are replaced by their default value or name', () => {
  const variables = { variableNames: ['id', 'name'], defaultVariableValues: ['7'] };
  assert.match(zplOf(createElement('text', { content: '%s %s %s', ...variables })), /\^FD7 {name} %s\^FS/);
  assert.match(zplOf(createElement('text', { content: '100%s' })), /\^FD100%s\^FS/);
});

test('a template can be exported and imported', () => {
  const elements = [
    createElement('text', { x: 3, y: 4, content: 'Hi %s', variableNames: ['name'] }),
    createElement('box', { size: [1, 2] }),
    createElement('barcode', { barcodeType: 'QRCode', content: '' }),
  ];
  const json = JSON.stringify(exportTemplate('ship', elements));
  const imported = importTemplate(json);
  assert.equal(imported.templateName, 'ship');
  const withoutId = ({ id, ...element }) => element;
  assert.deepEqual(imported.elements.map(withoutId), elements.map(withoutId));
  assert.deepEqual(importTemplate(JSON.stringify(JSON.parse(json).zplTemplates[0])).elements.length, 3);
  assert.throws(() => importTemplate('{'), /Invalid JSON/);
  for (const other of ['null', '{}', '{"zplTemplates":[]}'])
    assert.throws(() => importTemplate(other), /No template found/);
});

test('the label size is converted to mm', () => {
  assert.deepEqual(labelSizeMm({ width: '4', height: '6', unit: '1' }), { width: 101.6, height: 152.4 });
  assert.deepEqual(labelSizeMm({ width: '5', height: '2.5', unit: '2' }), { width: 50, height: 25 });
  assert.equal(template.describeLabelSize(SETTINGS), '50 x 25 mm (50.0 x 25.0 mm)');
  assert.equal(canvasLayout(SETTINGS, { maxWidth: 500, maxHeight: 100 }).style.width, '200px');
});

test('dragging moves an element inside the label, or resizes a box', () => {
  const label = labelSizeMm(SETTINGS);
  const box = createElement('box', { x: 5, y: 5, size: [20, 10] });
  const drag = (handle, dx, dy, snapToGrid) => {
    const { x, y, props } = dragElement(box, handle, { dx, dy, label, snapToGrid });
    return [x, y, ...props.size];
  };
  assert.deepEqual(drag(null, 1.5, 2), [6.5, 7, 20, 10]);
  assert.deepEqual(drag(null, 1.5, 3, true), [5, 10, 20, 10]);
  assert.deepEqual(drag(null, -99, 99), [0, 24, 20, 10]);
  assert.deepEqual(drag('e', 3, 3), [5, 5, 23, 10]);
  assert.deepEqual(drag('se', -99, 3), [5, 5, 0.25, 13]);
});

test('every property can be shown and changed', () => {
  for (const [type, fields] of Object.entries(PROPERTIES)) {
    const element = createElement(type);
    assert.match(drawElement(element, 4).className, new RegExp(`designer-el-${type}`));
    for (const field of fields) assert.notEqual(readProperty(element, field), undefined, `${type}.${field.name}`);
  }
  const element = createElement('text');
  const field = (label) => PROPERTIES.text.find((property) => property.label.startsWith(label));
  const change = (label, input) => readProperty(writeProperty(element, field(label), input), field(label));
  assert.equal(change('X', '2.5'), 2.5);
  assert.equal(change('X', '-1'), 0);
  assert.equal(change('X', ''), 5); // unchanged
  assert.equal(change('Font height', '9'), 9);
  assert.equal(change('Variable names', ' a,, b '), 'a, b');
  assert.deepEqual(element, { ...createElement('text'), id: element.id });
});
