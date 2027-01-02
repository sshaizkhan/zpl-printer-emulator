const assert = require('node:assert/strict');
const { test } = require('node:test');
const { LayoutError, compose } = require('../compose');
const offline = require('../offline');
const { readLabel } = require('../check/reader');

const PAPER = { width: '4', height: '3', unit: '1', density: '8' };

/** Composes, and prints what comes out. Returns each label with its texts and barcodes. */
async function print(layout, { paper = PAPER, ...options } = {}) {
  const { zpl, ...result } = await compose(layout, paper, options);
  const { findings } = await offline.inspect(zpl, paper, { withOverlaps: true });
  const labels = [];
  for (const job of (await offline.listLabels(zpl, paper)).labels) {
    const { label } = await offline.printLabel(job, paper);
    labels.push({
      texts: label.fields.filter(({ type }) => type === 'text').map(({ data }) => data.replace(/\n$/, '')), // a centred text ends with a new line
      barcodes: (await readLabel(label.image, label.fields)).barcodes.map(({ type, data }) => `${type} ${data}`),
    });
  }
  return { ...result, zpl, labels, findings: findings.filter(({ severity }) => severity !== 'info') };
}

/** A simple CSV */
const readRows = (csv) => {
  const [names, ...rows] = csv.split('\n').map((line) => line.split(','));
  return rows.map((row) => Object.fromEntries(names.map((name, i) => [name, row[i]])));
};

/** The x and height of the field with this text */
function placeOf(zpl, text) {
  const line = zpl.split('\n').find((each) => /\^FD(.*?)(?:\\&)?\^FS/.exec(each)?.[1] === text);
  const [, x, y, height] = /\^FO(\d+),(\d+)\^A0N,(\d+)/.exec(line).map(Number);
  return { x, y, height };
}

const FULL = `# Blue Widget | > ## Lot 42
---
| Width | Height |
|----|--:|
| 40 mm | 25 mm |
{
From<br>### 18 Tannery Lane
||
To
402 Harbor Street
}
Keep this side up. Store it in a dry place, and do not put anything heavy on top of it.
[code128 WID-42] | [qr bare https://example.com/42]`;

test('a label has all texts and barcodes, and the check finds no mistake', async () => {
  const { zpl, labels, findings } = await print(FULL);
  assert.deepEqual(findings, []);
  assert.equal(labels.length, 1);
  const [{ texts, barcodes }] = labels;
  for (const text of ['Blue Widget', 'Lot 42', 'Width', '25 mm', '18 Tannery Lane', 'To'])
    assert.ok(texts.includes(text));
  assert.deepEqual(barcodes.sort(), ['code128 WID-42', 'qrcode https://example.com/42']);

  const [title, lot, width, from, to] = ['Blue Widget', 'Lot 42', 'Width', 'From', 'To'].map((t) => placeOf(zpl, t));
  assert.ok(title.height > lot.height && lot.height > width.height);
  assert.ok(title.y < width.y && width.y < from.y);
  assert.ok(to.x > from.x + 300);
});

test('frames, boxes, bars and free space are drawn, and nothing is printed over them', async () => {
  const layout = `[[
! ^ # Danger
! ^ Two rows
***
{
[
Packed by
_
]
|
# > 14
}
| a | b |
|  |  |
| 1 | 2 | 3 |
A text > at the right
Store at &gt; 5 C
^ A text that is a bit too long for one line of this label, and is in the middle
]]`;
  const { zpl, labels, findings } = await print(layout);
  assert.deepEqual(findings, []);
  const texts = [
    'Danger',
    'Two rows',
    'Packed by',
    '14',
    'a',
    'b',
    '1',
    '2',
    '3',
    'A text',
    'at the right',
    'Store at > 5 C',
  ];
  for (const text of texts) assert.ok(labels[0].texts.includes(text), text);
  const fieldOf = (text) => zpl.split('\n').find((line) => /\^FD(.*?)(?:\\&)?\^FS/.exec(line)?.[1] === text);
  assert.match(fieldOf('Danger'), /\^FR/); // white
  assert.doesNotMatch(fieldOf('a'), /\^FR/);
  for (const text of ['14', 'at the right']) assert.match(fieldOf(text), /\^FB\d+,1,\d+,R/);
  const [, width, height] = /\^FO\d+,\d+\^GB(\d+),(\d+)/.exec(zpl).map(Number);
  assert.ok(width > 750 && height > 550, 'the frame is as large as the label');
});

test('each kind of barcode can be read', async () => {
  const kinds = {
    'code128 A-1': 'code128 A-1',
    'gs1-128 (01)09501101530003(10)AB1': 'code128 (01)09501101530003(10)AB1',
    'code39 abc-1': 'code39 ABC-1',
    'code93 ABC-1': 'code93 ABC-1',
    'ean13 400638133393': 'ean13 4006381333931',
    'ean8 9638507': 'ean8 96385074',
    'itf 123456': 'interleaved2of5 123456',
    'qr bare A^B~C': 'qrcode A^B~C',
    'datamatrix A-1': 'datamatrix A-1',
    'aztec A-1': 'aztec A-1',
    'pdf417 A-1': 'pdf417 A-1',
  };
  const layout = Object.keys(kinds)
    .map((code) => `[${code}]`)
    .join('\n===\n');
  const { labels, findings } = await print(layout);
  assert.deepEqual(findings, []);
  assert.deepEqual(
    labels.map(({ barcodes }) => barcodes),
    Object.values(kinds).map((text) => [text])
  );
});

test('a table gives a label for each row, with values that are only texts', async () => {
  const rows = [
    { Name: '# 1 | "A" ^ ~', ean: '4006381333931' },
    { Name: 'A name that is much longer than the first one', ean: '5901234123457' },
  ];
  const { labels, findings } = await print('## {name}\n[ean13 {EAN}]\n===\nEnd', { rows });
  assert.deepEqual(findings, []);
  assert.deepEqual(
    labels.map(({ texts }) => texts.filter((text) => !/^\d+$/.test(text))),
    [['# 1 | "A" ^ ~'], ['A name that is much longer than the first one'], ['End']]
  );
  assert.deepEqual(labels[1].barcodes, ['ean13 5901234123457']);
});

test('each design can have a table of its own', async () => {
  const layout = '# {name}\n@data\nname\nTea\nMilk\n===\nAlone\n===\n{lot}\n@data\nlot\nA-1';
  const { labels } = await print(layout, { readRows });
  assert.deepEqual(
    labels.map(({ texts }) => texts),
    [['Tea'], ['Milk'], ['Alone'], ['A-1']]
  );
  const wrong = layout.replace('{lot}', '{price}');
  await assert.rejects(compose(wrong, PAPER, { readRows }), /There is no column for {price}/);
  await assert.rejects(compose('A\n@data\nlot\nA-1', PAPER, { readRows }), /no {column}/);
});

test('a text can have a line to write on, in place of its underscores', async () => {
  const { zpl, labels, findings } = await print('# Check\nDate ____ Signed by ______\n| Name ___ | a_b |\n____');
  assert.deepEqual(findings, []);
  assert.deepEqual(labels[0].texts, ['Check', 'Date', 'Signed by', 'Name', 'a_b']);
  const line = (text) => {
    const fields = zpl.split('\n');
    return /\^FO(\d+),(\d+)\^GB(\d+),/.exec(fields[fields.findIndex((each) => each.includes(`^FD${text}^`)) + 1]);
  };
  for (const text of ['Date', 'Signed by', 'Name']) {
    const [, x, y, width] = line(text).map(Number);
    const place = placeOf(zpl, text);
    assert.ok(x > place.x + 20 && width > 100, text);
    assert.ok(y > place.y + place.height * 0.6 && y < place.y + place.height * 1.2, text);
  }
});

test('marks can be in any order, and the space after them can be missing', async () => {
  const { zpl, labels } = await print('# ! CLOSED\n## ^Pool\nA | >[code128 B-1]\n~ Small note\nNormal');
  assert.deepEqual(labels[0].texts.slice(0, 2), ['CLOSED', 'Pool']);
  assert.deepEqual(labels[0].barcodes, ['code128 B-1']);
  assert.match(zpl, /\^FR\S*\^FDCLOSED/);
  assert.match(zpl, /,C,0\^FDPool/);
  assert.ok(placeOf(zpl, 'Small note').height < placeOf(zpl, 'Normal').height);
});

test('free space becomes smaller before a label is refused', async () => {
  const steps = Array.from({ length: 7 }, (_, i) => `${i + 1}. Turn the valve and wait for a minute.`).join('\n_\n');
  const { findings } = await print(`! # STEPS\n${steps}\n[code128 A-1]`, { least: 24 });
  assert.deepEqual(findings, []);
});

test('labels of a table have the same sizes', async () => {
  const rows = [{ name: 'Tea' }, { name: 'A lot of green tea from a very far place' }, { name: 'Milk' }];
  const { zpl } = await print('{name}\nFixed text', { rows });
  const heights = zpl.match(/\^A0N,\d+,\d+(?=\S*\^FDFixed)/g);
  assert.equal(heights.length, 3);
  assert.equal(new Set(heights).size, 1);
});

test('labels of a table have everything at the same place, with room for the longest value', async () => {
  const layout =
    '## {name}\n---\n{\n~ Case\n# {case}\n|\n[qr {case}]\n}\n[code128 {case}]\n@data\nname,case\nLamp,A1\n';
  const long = 'Radio microphones with their spare batteries and two chargers,CASE-1207';
  const { zpl, findings } = await print(layout + long, { readRows });
  assert.deepEqual(findings, []);
  const [first, second] = zpl.split('^XZ').map((label) => label.replace(/\^FB[^^]*|\^FD[^^]*|\^BY[^]*?(?=\^FD)/g, ''));
  const boxes = (label) => label.match(/\^FO\d+,\d+\^GB.*/g);
  const texts = (label) => label.match(/,\d+\^A0N,\d+/g);
  assert.deepEqual(boxes(first), boxes(second));
  assert.deepEqual(texts(first), texts(second));
});

test('a bar in the first row goes to the edges, and another one only as far as the texts', async () => {
  const { zpl, findings } = await print('! DANGER\nKeep out\n! STOP');
  assert.deepEqual(findings, []);
  const bars = Array.from(zpl.matchAll(/\^FO(\d+),(\d+)\^GB(\d+)/g), (match) => match.slice(1).map(Number));
  assert.deepEqual(bars[0], [0, 0, 812]);
  assert.ok(bars[1][0] > 0 && bars[1][2] < 812);
});

test('columns can have widths, and boxes beside each other are equally high', async () => {
  const { zpl } = await print('{ 3:1\n[\nOne\nTwo\nThree\n]\n|\n[\nFour\n]\n}');
  const [wide, narrow] = Array.from(zpl.matchAll(/\^GB(\d+),(\d+)/g), (match) => match.slice(1).map(Number));
  assert.ok(Math.abs(wide[0] / narrow[0] - 3) < 0.1);
  assert.equal(wide[1], narrow[1]);
  await assert.rejects(compose('{ 2:1:1\na\n|\nb\n}', PAPER), /Line 1: there are 2 columns/);
});

test('a name can have its larger value on the same line', async () => {
  const { zpl, labels } = await print('> Total weight ## 804 kg\nItem # 5');
  assert.deepEqual(labels[0].texts, ['Total weight', '804 kg', 'Item # 5']);
  const value = /\^FO(\d+),\d+\^A0N,(\d+),.*\^FD804 kg/.exec(zpl).map(Number);
  const name = /\^A0N,(\d+),.*\^FDTotal/.exec(zpl).map(Number);
  assert.ok(value[1] > 400 && value[2] > name[1]);
});

test('a full label gets smaller gaps before it is refused, also with a QR code at 600 dpi', async () => {
  const paper = { width: '2', height: '1', unit: '1', density: '24' };
  const table = '| Ear | Material | Bore |\n| Left | Silicone | Horn, 3 mm |\n| Right | Acrylic | 3 mm |';
  const seal =
    '{\n! # PASSED\n~ Final test | ~ Tested by\n12 May 2027 | Bench 4\n|\n[qr https://test.example.com/50418]\n}';
  const layout = `## Ear mould 9162 | > 1 of 2\n${table}\n^ [code128 EM9162-1]\n===\n${seal}`;
  const { labels, findings } = await print(layout, { paper, least: 48 });
  assert.deepEqual(findings, []);
  assert.deepEqual(
    labels.map(({ barcodes }) => barcodes),
    [['code128 EM9162-1'], ['qrcode https://test.example.com/50418']]
  );
});

test('a label without room tells how much is missing, and if the others fit', async () => {
  const full = Array.from({ length: 30 }, (_, i) => `Row ${i}`).join('\n');
  const check = (layout, message) => assert.rejects(compose(layout, PAPER, { least: 30 }), message);
  await check(`One\n===\n${full}`, /Label 2: there is no room .* It is \d+ dots too high\. The other labels fit\./);
  await check(`${full}\n===\n${full}`, /Label 1: .* Labels with the same problem: 2\.$/);
  await check('Wonderful'.repeat(12), /A word or barcode is too wide/);
});

test('no text is smaller than asked, and what has no room is refused', async () => {
  const text = 'Some words that need a lot of room. '.repeat(8).trim();
  const { zpl, findings } = await print(text, { least: 40 });
  assert.deepEqual(findings, []);
  for (const [, height] of zpl.matchAll(/\^A0N,(\d+)/g)) assert.ok(height >= 40);
  await assert.rejects(compose(text, PAPER, { least: 120 }), /Label 1: there is no room/);
});

test('mistakes in a layout are told with their line', async () => {
  for (const [layout, message, rows] of [
    ['', /The layout is empty/],
    ['A\n[ean13 4006381333932]', /Line 2: the check digit of 4006381333932 is wrong. 4006381333931 would be right/],
    ['[qrcode A]', /Line 1: there is no barcode qrcode/],
    ['[gs1-128 0195]', /identifiers in brackets/],
    ['{\nA\n|\nB', /Line 1: the { has no }/],
    ['A\n}', /Line 2: this } does not belong/],
    ['A\n[[\nB\n]', /Line 2: the \[\[ has no ]]/],
    ['{ 1:2\nA\nB\n}', /Line 1: without a \| the widths are for one table/],
    ['{ 1:3:2\n| A | B |\n}', /Line 1: without a \| the widths/],
    ['{price}', /There is no column for {price}/, [{ name: 'A' }]],
    ['A', /no {column}/, [{ name: 'A' }]],
  ]) {
    await assert.rejects(
      compose(layout, PAPER, { rows }),
      (err) => err instanceof LayoutError && message.test(err.message)
    );
  }
});

test('the check tries smaller sizes, and stops when the time is over', async () => {
  const finding = { severity: 'warning', id: 'cut_off', message: 'x' };
  let calls = 0;
  const inspect = async () => ({ findings: calls++ ? [] : [finding] });
  const sizes = async (options) => (await compose('# A', PAPER, options)).zpl;
  assert.notEqual(await sizes({ inspect }), await sizes());
  assert.equal(calls, 2);
  assert.deepEqual((await compose('A', PAPER, { inspect: async () => ({ findings: [finding] }) })).findings, [
    { label: 1, ...finding },
  ]);
  const { unchecked, labels } = await compose('A\n===\nB', PAPER, { inspect, seconds: 0 });
  assert.deepEqual([unchecked, labels, calls], [2, 2, 2]);
});

test('a value of a table is only printed, whatever it looks like', async () => {
  const values = [
    'bare hands',
    'bare A123',
    '[qr ALPHA]',
    'a | b',
    '# 1',
    '> x',
    '---',
    'A<br>B',
    '&gt;',
    'A^B~C_D\\E',
    '{id}',
  ];
  const rows = values.map((id) => ({ id }));
  const { labels, findings } = await print('{id}', { rows });
  assert.deepEqual(findings, []);
  assert.deepEqual(
    labels,
    values.map((text) => ({ texts: [text], barcodes: [] }))
  );
  for (const [kind, type] of [
    ['qr', 'qrcode'],
    ['code128', 'code128'],
    ['code128 bare', 'code128'],
    ['pdf417', 'pdf417'],
  ]) {
    const printed = await print(`[${kind} {id}]`, { rows });
    assert.deepEqual(
      printed.labels.map(({ barcodes }) => barcodes),
      values.map((data) => [`${type} ${data}`])
    );
  }
  const { zpl } = await compose('[code128 bare {id}]', PAPER, { rows });
  assert.ok(zpl.match(/\^BCN,\d+,N,/g).length === values.length);
});

test('a value with several lines has them in a text, and keeps them in a barcode', async () => {
  const { labels } = await print('{a} | [qr {a}]', { rows: [{ a: '18 Tannery Lane\r\nSampletown' }] });
  assert.deepEqual(labels[0].texts, ['18 Tannery Lane', 'Sampletown']);
  assert.deepEqual(labels[0].barcodes, ['qrcode 18 Tannery Lane\r\nSampletown']);
});

test('a label without anything on it is refused, and an empty cell is not', async () => {
  const refuses = (layout, rows, message) =>
    assert.rejects(compose(layout, PAPER, { rows }), (err) => err instanceof LayoutError && message.test(err.message));
  await refuses('{name}', [{ name: 'Apple' }, { name: '' }, { name: 'Pear' }], /^row 2: its label would be empty/);
  await refuses('{\n{name}\n|\n_\n}', [{ name: ' ' }], /^row 1: /);
  await refuses('[qr {name}]', [{ name: 'A' }, { name: '' }], /^row 2: the qr has no data \(line 1 of the layout\)/);
  await refuses('[ean13 {name}]', [{ name: '4006381333932' }], /^row 1: the check digit/);
  await refuses('A\n===\n_', undefined, /^Label 2: there is nothing on it/);
  const inspect = async () => ({ findings: [], labels: 0 });
  await assert.rejects(compose('A', PAPER, { inspect }), /Label 1: there is nothing on it/);

  const rows = [
    { name: 'Apple', lot: '12' },
    { name: '', lot: '13' },
    { name: 'Pear', lot: '' },
  ];
  const { labels } = await print('| Name | {name} |\n| Lot | {lot} |', { rows });
  assert.deepEqual(
    labels.map(({ texts }) => texts.filter((text) => text !== 'Name' && text !== 'Lot')),
    [['Apple', '12'], ['13'], ['Pear']]
  );
});

test('two columns with the same name are refused, in any order', async () => {
  for (const row of [
    { code: 'A-1', Code: 'B-2' },
    { Code: 'B-2', code: 'A-1' },
    { code: 'A-1', ' code ': 'B-2' },
  ])
    await assert.rejects(compose('{code}', PAPER, { rows: [row] }), /columns 1 and 2 have the same name/);
  assert.deepEqual((await print('{ CODE }', { rows: [{ Code: 'A-1' }] })).labels[0].texts, ['A-1']);
});

test('the number of labels is limited with the repeated and the single ones, before any is drawn', async () => {
  const rows = (length) => Array.from({ length }, () => ({ id: 'A' }));
  const inspect = () => assert.fail('a label was checked');
  for (const [layout, count, total] of [
    ['{id}\n===\n{id}', 3, 6],
    ['{id}\n===\nEnd', 5, 6],
    ['A\n===\nB\n===\nC\n===\nD\n===\nE\n===\nF', undefined, 6],
  ]) {
    const options = { rows: count && rows(count), most: 5, inspect };
    await assert.rejects(compose(layout, PAPER, options), new RegExp(`There are ${total} labels, and at most 5`));
  }
  assert.equal((await compose('{id}\n===\nEnd', PAPER, { rows: rows(4), most: 5 })).labels, 5);
});

test('a check that did not run is told with its label and reason, apart from the time', async () => {
  const skip = (check) => ({ check, reason: 'too_large', message: 'x', line: 1 });
  let calls = 0;
  const inspect = async () => ({ findings: [], skipped: calls++ ? [skip('layout'), skip('scan'), skip('scan')] : [] });
  const { skipped, unchecked } = await compose('A\n===\n[qr A]', PAPER, { inspect });
  const expected = { label: 2, reason: 'too_large', message: 'x' };
  assert.deepEqual(skipped, [
    { ...expected, check: 'layout' },
    { ...expected, check: 'scan' },
  ]);
  assert.equal(unchecked, 0);
  const late = await compose('A\n===\nB', PAPER, { inspect, seconds: 0 });
  assert.deepEqual([late.skipped, late.unchecked], [[], 2]);
});

test('a label can have squares to tick, and black cells in a table', async () => {
  const layout =
    '# List\n[ ] Two paddles | [ ] One bailer\n| ! Machine | >!Minutes |\n| Wash | >55 |\n===\n' +
    '! | Machine | > Minutes |\n| Dryer | > 45 |\nA | ! B\n===\n | > Opens\nFriday | >8:30\n_ | # >£6.50';
  const { zpl, labels, findings } = await print(layout);
  assert.deepEqual(findings, []);
  assert.deepEqual(
    labels.map(({ texts }) => texts),
    [
      ['List', 'Two paddles', 'One bailer', 'Machine', 'Minutes', 'Wash', '55'],
      ['Machine', 'Minutes', 'Dryer', '45', 'A', 'B'],
      ['Opens', 'Friday', '8:30', '£6.50'],
    ]
  );
  const [first, second] = zpl.split('^XZ');
  for (const text of ['Machine', 'Minutes']) {
    assert.match(first, new RegExp(`\\^FR\\S*(?:\\^FB\\S*)?\\^FD${text}`));
    assert.match(second, new RegExp(`\\^FR\\S*(?:\\^FB\\S*)?\\^FD${text}`));
  }
  assert.doesNotMatch(first, /\^FR\S*\^FDWash/);
  const squares = Array.from(first.matchAll(/\^GB(\d+),(\d+),/g)).filter(([, width, height]) => width === height);
  assert.equal(squares.length, 2);
});

test('a box that is only for a value is left out if there is none, and the rest keeps its place', async () => {
  const layout = 'Number {id}\n[\n^ {note}\n]\nEnd\n@data\nid,note\n1,Two bags\n2,';
  const { zpl, findings } = await print(layout, { readRows });
  assert.deepEqual(findings, []);
  const [first, second] = zpl.split('^XZ');
  assert.match(first, /\^GB/);
  assert.doesNotMatch(second, /\^GB/);
  assert.deepEqual(placeOf(first, 'End'), placeOf(second, 'End'));
});

test('a bar at the top of a frame touches it, and { || divides all columns', async () => {
  const { zpl } = await print('[[\n! HOLD\n{ ||\nA\n|\nB\n}\n]]');
  const [frame, bar] = Array.from(zpl.matchAll(/\^FO(\d+),(\d+)\^GB(\d+)/g), (match) => match.slice(1).map(Number));
  assert.deepEqual(bar, frame);
  assert.match(zpl, /\^GB2,\d+,2\^FS/);
});

test('a title uses the free room, in two lines if it is long', async () => {
  const paper = { width: '4', height: '6', unit: '1', density: '8' };
  const { zpl, findings } = await print('# ^ 4\nFeed barley\n===\n# Mineral lick for cattle\nBatch 7', { paper });
  assert.deepEqual(findings, []);
  assert.ok(placeOf(zpl, '4').height > 300);
  assert.match(zpl, /\^FB\d+,2,\S*\^FDMineral/);
});

test('texts of the same level beside each other have the same size', async () => {
  const { zpl } = await print('{ 1:1:2\nLast\n### 3 September 2027\n|\nNext\n### May 2028\n|\nA\n}');
  assert.deepEqual(placeOf(zpl, '3 September 2027').height, placeOf(zpl, 'May 2028').height);
});

test('both lines of a title and all titles in a row have the same size', async () => {
  const { zpl, findings } = await print('# CRIME<br>FICTION\n# Route 4 | # > Stop 1170');
  assert.deepEqual(findings, []);
  const heightOf = (text) => placeOf(zpl, text).height;
  assert.equal(heightOf('CRIME'), heightOf('FICTION'));
  assert.equal(heightOf('Route 4'), heightOf('Stop 1170'));
});

test('a title can have a square to tick, as large as its letters', async () => {
  const { zpl, labels, findings } = await print('Result\n{\n# [ ] Pass\n|\n# [ ] Fail\n}\n# [ ] Yes | # [ ] No');
  assert.deepEqual(findings, []);
  assert.deepEqual(labels[0].texts.sort(), ['Fail', 'No', 'Pass', 'Result', 'Yes']);
  const squares = Array.from(zpl.matchAll(/\^FO(\d+),(\d+)\^GB(\d+),\3,/g), (match) => match.slice(1).map(Number));
  assert.equal(squares.length, 4);
  assert.ok(Math.abs(placeOf(zpl, 'Pass').height - placeOf(zpl, 'Fail').height) < 3);
  ['Pass', 'Fail', 'Yes', 'No'].forEach((text, i) => {
    const { x, height } = placeOf(zpl, text);
    const [left, , size] = squares[i];
    assert.ok(size > height * 0.7 && size < height * 1.3, `${text}: ${size} beside ${height}`);
    assert.ok(x > left + size && x < left + size + height, text);
  });
});

test('table rows without any text are drawn, to write in them', async () => {
  const { zpl, findings } = await print('| DATE DUE | NAME |\n|---|---|\n| | |\n| | |\n| | |');
  assert.deepEqual(findings, []);
  assert.equal(Array.from(zpl.matchAll(/\^GB(\d+),2,2\^FS/g)).length, 3);
});

test('the widths of { can be for the columns of one table', async () => {
  const layout = '| A | B |\n| C | D |';
  const { zpl } = await print(`{ 1:3\n${layout}\n}\n===\nx\n${layout}`);
  const [narrow, equal] = zpl.match(/\^XA.*?\^XZ/gs).map((each) => placeOf(each, 'B').x);
  assert.ok(narrow < equal - 100);
});

test('a table of values can stand before its label', async () => {
  const { labels } = await print('@data\nname\nOne\nTwo\n===\nBay {name}', { readRows });
  assert.deepEqual(
    labels.map(({ texts }) => texts),
    [['Bay One'], ['Bay Two']]
  );
});

test('a label can be printed sideways, with each barcode in its place', async () => {
  const layout = '! Dock\n# ^ BAY 12\n| A | B |\n[ean13 950110153601] | [qr MORE]\n[pdf417 HELLO] | [datamatrix ABC]\n';
  const end = 'This text needs more than one line, because it has so many words that no label could have them on one.';
  const paper = { width: '4', height: '6', unit: '1', density: '8' };
  const { zpl, labels, findings } = await print(`@sideways\n${layout}${end}\n===\nUpright`, { paper });
  assert.deepEqual(findings, []);
  assert.deepEqual(labels[0].barcodes.sort(), (await print(layout, { paper })).labels[0].barcodes.sort());
  const [first, second] = zpl.match(/\^XA.*?\^XZ/gs);
  assert.doesNotMatch(first, /\^A0N|\^B[^QY]N/);
  assert.match(first, /\^PW812\^LL\d+/);
  assert.match(second, /\^A0N.*Upright/);
  // The bar at the top is at the right side then, and a text starts at the top of the paper
  const [, x, y, width, height] = /\^FO(\d+),(\d+)\^GB(\d+),(\d+)/.exec(first).map(Number);
  assert.deepEqual([x + width, y, height > width], [812, 0, true]);
});

test('a short line of a title is as large as the long one, and an empty one keeps the places', async () => {
  const paper = { width: '4', height: '3', unit: '1', density: '8' };
  const { zpl } = await print('# SALE<br># Ground floor garden chairs', { paper });
  const heights = Array.from(zpl.matchAll(/\^A0N,(\d+)/g), ([, height]) => Number(height));
  assert.equal(new Set(heights).size, 1);
  assert.ok(heights[0] > 100);

  const table = await print('# {t}\nfoo bar\n@data\nt,u\nInternational Distribution,1\n,2', { paper, readRows });
  const [first, second] = table.zpl.match(/\^XA.*?\^XZ/gs);
  assert.deepEqual(placeOf(first, 'foo bar'), placeOf(second, 'foo bar'));
});

test('the smaller of two titles decides for both columns', async () => {
  const paper = { width: '2', height: '1.5', unit: '1', density: '8' };
  const { zpl } = await print('{ 1:1\n## Warehouse north\n|\n## International\n}', { paper });
  assert.equal(placeOf(zpl, 'Warehouse north').height, placeOf(zpl, 'International').height);
});

test('a square can stand after a text that ends like a mark', async () => {
  const { zpl, labels } = await print('Fragile! [ ] Yes [ ] No\nRoom # [ ] One\n> [ ] Two');
  assert.deepEqual([...labels[0].texts].sort(), ['Fragile!', 'No', 'One', 'Room #', 'Two', 'Yes']);
  assert.equal(Array.from(zpl.matchAll(/\^GB(\d+),\1,/g)).length, 4);

  const marked = await print('Checked by > [ ] OK\nResult<br># [ ] Pass<br> [ ] Fail\nStatus ## [ ] Good');
  assert.deepEqual([...marked.labels[0].texts].sort(), [
    'Checked by',
    'Fail',
    'Good',
    'OK',
    'Pass',
    'Result',
    'Status',
  ]);
  assert.ok(placeOf(marked.zpl, 'OK').x > 500);

  const several = await print('Checked > [ ] Yes > [ ] No\n[ ] Pass ## [ ] Fail\nWeight<br>net ## [ ] OK');
  assert.deepEqual([...several.labels[0].texts].sort(), [
    'Checked',
    'Fail',
    'No',
    'OK',
    'Pass',
    'Weight',
    'Yes',
    'net',
  ]);
  assert.equal(Array.from(several.zpl.matchAll(/\^GB(\d+),\1,/g)).length, 5);
});

test('a sideways label can have empty rows, and a text that fits at 600 dpi', async () => {
  const paper = { width: '3', height: '4', unit: '1', density: '8' };
  assert.deepEqual((await print('@sideways\n| DATE DUE | NAME |\n| | |\n| | |', { paper })).findings, []);
  const large = { width: '4', height: '6', unit: '1', density: '24' };
  assert.deepEqual((await print('@sideways\n# ^ DOCK\n## ^ Gate 12', { paper: large })).findings, []);
});
