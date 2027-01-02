const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { VirtualPrinter, defaults, offline } = require('..');
const { SKIPPED } = require('../check');

const inspect = (zpl, settings, options) =>
  new VirtualPrinter({ ...defaults, width: '4', height: '3', ...settings }).inspect(zpl, options);
const ONLY_INSPECT = 'text_overlaps'; // /api/check does not look for it
const at = (field) => `^FO50,50${field}^FS`;
const inLabel = (...fields) => `^XA${fields.join('')}^XZ`;
const skippedOf = ({ skipped }) => skipped.map(({ check, reason }) => `${check} ${reason}`);

const docs = fs.readFileSync(path.join(__dirname, '../../docs/check-findings.md'), 'utf8').replaceAll('\r\n', '\n');
// What the first column of a table has, after a heading
const documented = (heading) =>
  Array.from(
    docs
      .split(`## ${heading}\n`)[1]
      .split('\n## ')[0]
      .matchAll(/^\| `(\w+)`/gm),
    ([, id]) => id
  ).sort();

const LINE = at('^GB20,20,2');
const CODE_128 = '^FO200,100^BY2^BCN,80,N^FDPACK-42^FS';
const EXAMPLES = {
  empty_command: inLabel('^', LINE),
  unknown_command: inLabel('^QQ', LINE),
  stray_text: `stray ${inLabel(LINE)}`,
  tilde_in_data: inLabel(at('^A0N,30^FDa ~b')),
  missing_xa: `${LINE}^XZ`,
  missing_xz: `^XA${LINE}`,
  missing_fs: inLabel('^FO50,50^A0N,30^FDText'),
  invalid_parameter: inLabel(at('^A0N,x^FDText')),
  extra_parameters: inLabel('^LH0,0,5', LINE),
  duplicate_data: inLabel(at('^A0N,30^FDa^FDb')),
  duplicate_barcode: inLabel(at('^BCN,50^B3N,N,50^FDA')),
  field_without_data: inLabel(at('^A0N,30'), LINE),
  data_empty: inLabel(at('^BCN,50^FD'), LINE),
  invalid_hex: inLabel(at('^A0N,30^FH^FD_ZZ')),
  hex_replaces_text: inLabel(at('^A0N,30^FH^FDAB_4D20')),
  utf8_misread: inLabel(at('^A0N,30^FDCafé')),
  unknown_font: inLabel(at('^AJN,30^FDText')),
  font_missing: inLabel(at('^A@N,30,30,E:NO.TTF^FDText')),
  character_not_in_font: inLabel('^CI28', at('^A0N,30^FDПри')),
  serial_increment: inLabel(at('^A0N,30^FD001^SFddd,A')),
  text_block_without_width: inLabel(at('^A0N,30^FB0^FDText')),
  text_too_long: inLabel(at('^A0N,30^FB100,1^FDSome words that need lines')),
  text_block_too_low: inLabel(at('^A0N,30^TBN,100,30^FDSome words that need lines')),
  image_foreign_data: inLabel(at('^GFA,2,2,1,FF.F0')),
  image_size_missing: inLabel(at('^GFA,,,,FF')),
  image_rows_uneven: inLabel(at('^GFA,3,3,2,FFFFFF')),
  image_size_mismatch: inLabel(at('^GFA,4,4,2,FFFF')),
  format_missing: inLabel('^XFR:NO.ZPL^FS'),
  formats_too_large: `^XA^DFR:A.ZPL^FS${LINE}^XZ${inLabel('^XFR:A.ZPL^FS'.repeat(1001))}`,
  graphic_missing: inLabel(at('^XGR:NO.GRF,1,1')),
  file_damaged: `~DYR:A,A,G,1,1,:B64:AAAA:0000${inLabel(LINE)}`,
  storage_full: `~DGR:L.GRF,6291457,6291457,,${inLabel(LINE)}`,
  label_length_unused: inLabel('^LL300', LINE),
  label_length_late: inLabel('^MNN', LINE, '^LL300'),
  barcode_data_length: inLabel(at('^BEN,50^FD123')),
  barcode_invalid_character: inLabel(at('^B3N,N,50^FDabc')),
  barcode_check_digit: inLabel(at('^BEN,50^FD4006381333930')),
  barcode_digit_added: inLabel(at('^B2N,50^FD123')),
  upce_product: inLabel(at('^B9N,50^FD1234500001')),
  unknown_symbol: inLabel(at('^GSN,50,50^FDZ'), LINE),
  qr_header_missing: inLabel(at('^BQN,2,4^FDhttps://example.com')),
  datamatrix_quality: inLabel(at('^BXN,6^FDText')),
  datamatrix_fnc1: inLabel(at('^BXN,6,200^FD_101')),
  pdf417_too_much_data: inLabel(at(`^B7N,5,0,1,3^FD${'Text '.repeat(40)}`), LINE),
  text_hidden: inLabel('^FO40,40^GB300,60,60^FS', at('^A0N,30^FDText')),
  text_overlaps: inLabel(at('^A0N,60^FDTitle'), '^FO60,70^A0N,40^FDUnder it^FS'),
  outside_label: inLabel('^FO900,50^GB20,20,2^FS'),
  cut_off: inLabel('^FO800,50^GB40,20,2^FS'),
  print_width_narrow: inLabel('^PW400', '^FO390,50^GB40,20,2^FS', '^FO390,90^GB40,20,2^FS'),
  not_printable: inLabel(at('^BEN,50^FDabc')),
  barcode_inverted: inLabel('^FO160,60^GB400,200,200^FS', CODE_128.replace('^FD', '^FR^FD')),
  barcode_covered: inLabel(CODE_128, '^FO260,90^GB20,100,20^FS'),
  barcode_too_close: inLabel(CODE_128, '^FO193,90^GB3,100,3^FS'),
  barcode_near_edge: inLabel('^FO10,50^BY2^B2N,80,N^FD12345678^FS'),
  barcode_too_thin: inLabel(at('^BY1^BCN,80^FDPACK-42')),
};

test('every mistake has its documented ID, and /api/check finds the same without it', async () => {
  assert.deepEqual(Object.keys(EXAMPLES).sort(), documented('IDs'));
  for (const [id, zpl] of Object.entries(EXAMPLES)) {
    const { findings } = await inspect(zpl, {}, { withOverlaps: true });
    const ids = findings.map((finding) => finding.id);
    assert.ok(ids.includes(id), `${id}: ${ids}`);
    assert.ok(
      ids.every((each) => EXAMPLES[each]),
      `${id}: ${ids}`
    );
    const problems = await new VirtualPrinter({ ...defaults, width: '4', height: '3' }).check(zpl);
    assert.deepEqual(
      problems,
      findings.filter(({ id: each }) => each !== ONLY_INSPECT).map(({ id: _, ...problem }) => problem)
    );
  }
});

test('only texts that are printed over something else overlap', async () => {
  const overlaps = async (...fields) => {
    const { findings } = await inspect(inLabel(...fields), {}, { withOverlaps: true });
    return findings.map(({ id, message }) => `${id} ${message}`);
  };
  const text = (x, y, data, font = '^A0N,40') => `^FO${x},${y}${font}^FD${data}^FS`;
  const BOX = '^FO50,50^GB300,80,3^FS';
  assert.deepEqual(await overlaps(text(40, 40, 'One'), text(45, 50, 'Two'), text(40, 200, 'Three')), [
    'text_overlaps It is printed over the text "One"',
  ]);
  assert.match(
    (await overlaps(BOX, text(70, 70, 'Much too wide for this small box'))).join(),
    /^text_overlaps .* a line/
  );
  for (const fields of [
    [BOX, text(70, 70, 'In the box')],
    [text(40, 40, 'Bold'), text(41, 40, 'Bold')],
    ['^FO40,40^GB400,80,80^FS', text(60, 60, 'White on black', '^A0N,40^FR')],
    [text(40, 40, 'One'), text(40, 90, 'Two'), text(300, 40, 'Three'), text(300, 90, 'Four'), text(40, 140, 'Five')],
  ])
    assert.deepEqual(await overlaps(...fields), []);
});

test('codes and texts that are meant are no mistakes', async () => {
  for (const zpl of [
    inLabel('^CI28', at('^A0N,30^FH^FDCaf_C3_A9 _5E 5_7E')),
    inLabel(at('^A0N,30^FH^FD_41_42_43')), // some programs write everything as codes
    inLabel('^FO40,40^GB300,60,60^FS', at('^A0N,30^FR^FDText')),
    inLabel('^FO40,40^GB300,60,3^FS', at('^A0N,30^FDText')),
    inLabel('^FO40,40^GB300,15,15^FS', at('^A0N,40^FDText')),
  ]) {
    assert.deepEqual((await inspect(zpl)).findings, [], zpl);
  }
});

test('the reasons are documented', () => {
  assert.deepEqual(Object.keys(SKIPPED).sort(), documented('What can be skipped'));
});

test('a label that was checked completely has nothing skipped', async () => {
  for (const zpl of [
    inLabel(CODE_128, LINE, at('^A0N,30^FB300,2^FDText')),
    inLabel('^PW400^LH0,0'),
    '~HS',
    `^XA^DFR:T.ZPL^FS${CODE_128}^XZ^XA^XFR:T.ZPL^FS^XZ`,
    `^XA^DFR:A.ZPL^FS${LINE}^XZ^XA^DFR:B.ZPL^FS^XFR:A.ZPL^FS^XZ^XA^XFR:B.ZPL^FS^XZ`,
  ]) {
    const { findings, skipped, skippedCount } = await inspect(zpl);
    assert.deepEqual([findings, skipped, skippedCount], [[], [], 0], zpl);
  }
});

test('what was skipped for a whole label is told with its position', async () => {
  const recall = '^XA^XFR:T.ZPL^FS^FN1^FDText^FS^XZ';
  const { skipped } = await inspect(`${inLabel(LINE)}\r\n${recall}`);
  const start = inLabel(LINE).length + 2;
  const place = { command: null, line: 2, column: 1, start, end: start + recall.length };
  const message = 'A file of this label is not stored';
  assert.deepEqual(skipped, [
    { check: 'layout', reason: 'file_missing', message, ...place },
    { check: 'scan', reason: 'file_missing', message, ...place },
  ]);

  assert.deepEqual(skippedOf(await inspect(recall, {}, { isAlone: true })), [
    'layout file_missing',
    'scan file_missing',
  ]);
  assert.deepEqual(skippedOf(await inspect(inLabel(at('^XGR:NO.GRF,1,1')))), ['layout file_missing']);
  assert.deepEqual(skippedOf(await inspect(`^XA${CODE_128}`)), ['layout missing_xz', 'scan missing_xz']);
  const large = { density: '24', width: '15', height: '20' };
  assert.deepEqual(skippedOf(await inspect(inLabel(CODE_128), large)), ['layout too_large', 'scan too_large']);
  assert.deepEqual(skippedOf(await inspect(inLabel(LINE), large)), ['layout too_large']);
});

test('a stored format that nothing recalls was not checked', async () => {
  const format = `^XA^DFR:T.ZPL^FS${CODE_128}^XZ`;
  assert.deepEqual(skippedOf(await inspect(format)), ['layout format_only', 'scan format_only']);
  // Replaced before it is recalled
  const { skipped } = await inspect(`${format}\n^XA^DFR:T.ZPL^FS${LINE}^XZ^XA^XFR:T.ZPL^FS^XZ`);
  assert.deepEqual(
    skipped.map(({ check, line }) => [check, line]),
    [
      ['layout', 1],
      ['scan', 1],
    ]
  );
});

test('a barcode that was not read is told', async () => {
  const plessey = '^FO50,50^BPN,N,50^FD12AF';
  const zpl = `^XA\n^FDCafé^FS\n${plessey}^FS\n${CODE_128}\n^XZ`;
  const [{ start, end, line, command, ...rest }, ...others] = (await inspect(zpl)).skipped;
  assert.equal(others.length, 0);
  assert.deepEqual([zpl.slice(start, end), line, command], [plessey, 3, '^BP']);
  assert.deepEqual([rest.check, rest.reason], ['scan', 'unsupported']);

  for (const [field, ...expected] of [
    [at('^BXN,6^FDText'), 'scan unsupported'],
    ['^FO760,100^BCN,80,N^FDPACK-42^FS', 'scan has_problem'],
    [at('^BCN,80,N^FD{{number}}'), 'scan placeholder'],
    [at('^BEN,80,N^FD{{number}}'), 'layout placeholder', 'scan placeholder'],
    [at('^A0N,30^FB300,2^FD{{text}}'), 'layout placeholder'],
    [at('^A0N,30^FD{{text}}')],
    [`${at('^BKN,N,50^FD4')}${CODE_128}`, 'scan reader_failed'],
  ]) {
    assert.deepEqual(skippedOf(await inspect(inLabel(field))), expected, field);
  }
});

test('the limits of a label are told', async () => {
  const cut = Array.from({ length: 30 }, (_, i) => `^FO800,${i * 15}^GB40,5,2^FS`);
  const { findings, skipped } = await inspect(inLabel(...cut));
  assert.ok(findings.length < 30);
  assert.ok(skipped.length && skipped.every(({ check, reason }) => `${check} ${reason}` === 'layout too_many_images'));
  const places = [...findings, ...skipped].map(({ start }) => start);
  assert.equal(new Set(places).size, 30); // each field was checked or is told

  const codes = Array.from({ length: 41 }, (_, i) => {
    const [x, y] = [(i % 6) * 110 + 30, Math.floor(i / 6) * 80 + 20];
    return `^FO${x},${y}^BXN,3,200^FDN${i}^FS`;
  });
  const covered = await inspect(inLabel(...codes, '^FO35,25^GB20,20,20^FS'));
  assert.deepEqual(skippedOf(covered), ['scan too_many_barcodes']);
});

test('totals count what is not listed', async () => {
  const { findings, counts, omitted, skipped, skippedCount } = await inspect(
    '^XA stray^XZ\n'.repeat(130) + `^XA^DFR:T.ZPL^FS${CODE_128}^XZ`.repeat(60)
  );
  assert.deepEqual([findings.length, skipped.length, skippedCount], [100, 100, 120]);
  assert.deepEqual(counts, { error: 0, warning: 130, info: 0 });
  assert.deepEqual(omitted, { error: 0, warning: 30, info: 0 });
});

test('an inspection changes nothing on the printer', async () => {
  const printer = new VirtualPrinter({ ...defaults });
  await printer.inspect(`^XA^DFE:T.ZPL^FS${LINE}^XZ^XA^CC+^XZ`);
  assert.deepEqual(skippedOf(await printer.inspect('^XA^XFE:T.ZPL^FS^XZ')), [
    'layout file_missing',
    'scan file_missing',
  ]);
});

test('the barcode of the broken shipping label is cut off and not read, and that of the fixed one is', async () => {
  const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, '../../fixtures/tools.json'), 'utf8'));
  const inspectCase = (name) => offline.inspect(cases.find(({ id }) => id === name).zpl);
  const broken = await inspectCase('shipping-broken');
  assert.deepEqual(
    broken.findings.map(({ id, start, end }) => [id, start, end]),
    [['cut_off', 161, 202]]
  );
  assert.deepEqual(
    broken.skipped.map(({ check, reason, start, end }) => [check, reason, start, end]),
    [['scan', 'has_problem', 161, 202]]
  );
  const fixed = await inspectCase('shipping-fixed');
  assert.deepEqual([fixed.findings, fixed.skipped], [[], []]);
});

test('a print width that cuts off several fields is told once, and only if the paper is wider', async () => {
  const cut = ['^FO390,50^GB40,20,2^FS', '^FO420,90^GB40,20,2^FS'];
  const find = async (zpl, settings) =>
    (await inspect(zpl, settings)).findings.filter(({ id }) => id === 'print_width_narrow');
  const [{ command, message }, ...others] = await find(inLabel('^PW400', ...cut));
  assert.equal(command, '^PW');
  assert.match(message, /only 400 of the 812 dots of the paper, which cuts off 2 fields .* \^PW812/);
  assert.deepEqual(others, []);
  assert.deepEqual(await find(inLabel('^PW400', cut[0])), []);
  assert.deepEqual(await find(inLabel('^PW400', '^FO20,20^GB40,20,2^FS')), []);
  assert.deepEqual(await find(inLabel('^PW812', ...cut.map((field) => field.replace('^FO', '^FO4')))), []);
  const wide = inLabel('^PW900', '^FO800,50^GB40,20,2^FS', '^FO800,90^GB40,20,2^FS');
  assert.deepEqual(await find(wide), []);
});
