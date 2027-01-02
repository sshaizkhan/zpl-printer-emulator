const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { offline } = require('..');

const TITLE = '^FO40,40^A0N,44,44^FDTest goods^FS';
const label = (...lines) => ['^XA', TITLE, ...lines, '^XZ', ''].join('\n');
const CODE = '^FO40,120^BY3^BCN,100,Y,N,N^FDTEST-0042^FS';

/** Corrects a label, which then has no mistakes. Returns what was changed, as [before, after] */
async function corrects(zpl) {
  const { zpl: fixed, changes, report } = await offline.fix(zpl);
  assert.deepEqual([report.counts.error, report.counts.warning], [0, 0], JSON.stringify(report.findings));
  assert.equal(
    changes.reduce((text, { before, after }) => text.replace(before, () => after), zpl),
    fixed
  );
  return changes.map(({ before, after }) => [before, after]);
}

test('each kind of mistake is corrected with one small change', { concurrency: true }, async (t) => {
  const cases = {
    'a zero in place of the letter O': [label('^F040,120^A0N,30,30^FDText^FS'), [['^F040,120', '^FO40,120']]],
    'a format with another name': [
      '^XA^DFE:BIN.ZPL^FS^FO40,40^A0N,40^FN1^FS^XZ\n^XA^XFE:BINS.ZPL^FS^FN1^FDA^FS^XZ',
      [['^XFE:BINS.ZPL', '^XFE:BIN.ZPL']],
    ],
    'a barcode that can move': [label('^FO500,120^BY3^BCN,100,Y,N,N^FDTEST-0042^FS'), [['^FO500,120', '^FO370,120']]],
    'a QR code that ^BY has moved down': [
      label(
        '^FO40,120^BY2,3,90^BCN,,N^FDTEST-0042^FS',
        '^FO500,120^BQN,2,4^FDQA,TEST-0042^FS',
        '^FO500,270^A0N,30^FDScan me^FS'
      ),
      [['^BQN,2,4', '^BY,,10^BQN,2,4']],
    ],
    'a barcode too close to the edge of the label': [
      label('^FO10,120^BY2^B2N,100,N^FD12345678^FS'),
      [['^FO10,120', '^FO20,120']],
    ],
    'a text that is cut off by the height of its block': [
      label('^FO40,120^A0N,30^TBN,250,40^FDKeep refrigerated at all times^FS'),
      [['^TBN,250,40', '^TBN,250,63']],
    ],
    'a word that is too wide for its block': [
      '^XA^PW812^FO0,40^A0N,200,200^FB812,1,0,C^FDA-14-03^FS^XZ',
      [['^A0N,200,200', '^A0N,184,184']],
    ],
    'a text over the bars above it': [
      label('^FO40,120^BY2^BUN,82,N,N,Y^FD41027733158^FS', '^FO40,205^A0N,24,24^FD410277331583^FS'),
      [['^FO40,205', '^FO40,225']],
    ],
    'a barcode without room, and another one that keeps its bars': [
      label('^BY3', '^FO40,120^BCN,100^FDTEST-0042-0043-0044-00^FS', '^FO40,300^BCN,100^FDA^FS'),
      [['^BCN,100^FDTEST-0042-0043-0044-00^FS\n^FO40,300^BCN,100', null]],
    ],
    'a text that is too wide': [
      label('^FO40,120^A0N,60,60^FDA long text that does not fit on this label^FS'),
      [['^A0N,60,60', null]],
    ],
    'a text over a barcode': [label(CODE, '^FO100,100^A0N,180,180^FDB7^FS'), [['^FO100,100', null]]],
    'a text block with too few lines': [
      label('^FO40,120^A0N,30,30^FB200,1^FDSome words that need more than one line^FS'),
      [['^FB200,1', null]],
    ],
    'a field without an end': [
      label('^FO40,120^A0N,30,30^FDOne', '^FO40,160^A0N,30,30^FDTwo^FS'),
      [['^FDOne', '^FDOne^FS']],
    ],
    'a QR code without its mode': [
      label('^FO40,120^BQN,2,6^FDhttps://example.com/1^FS'),
      [['^FDhttps://example.com/1', '^FDQA,https://example.com/1']],
    ],
    'an old Data Matrix': [label('^FO40,120^BXN,8^FDTEST-0042^FS'), [['^BXN,8', '^BXN,8,200']]],
    'a text on black': [
      label('^FO40,120^GB400,80,80^FS', '^FO60,140^A0N,40,40^FDKeep cool^FS'),
      [['^FDKeep cool', '^FR^FDKeep cool']],
    ],
    'a name that is read as a code': [
      label('^FO40,120^A0N,40,40^FH^FDAB_4D20 _B0C^FS'),
      [['^FDAB_4D20 _B0C', '^FDAB_5F4D20 _B0C']],
    ],
  };
  for (const [name, [zpl, expected]] of Object.entries(cases)) {
    await t.test(name, async () => {
      const changes = await corrects(zpl);
      assert.equal(changes.length, expected.length);
      for (const [i, [before, after]] of expected.entries()) {
        if (before.includes('\n')) assert.match(changes[i][1], /^\^BY2\n.*\^BY3$/s);
        else assert.equal(changes[i][0], before);
        if (after) assert.equal(changes[i][1], after);
      }
    });
  }
});

test('two mistakes of one label are both corrected', async () => {
  const changes = await corrects(label('^F040,300^A0N,30,30^FDText^FS', CODE.replace('^FO40', '^FO600')));
  assert.equal(changes.length, 2);
});

test('a label without mistakes stays as it is', async () => {
  const zpl = label(CODE).replaceAll('\n', '\r\n');
  assert.deepEqual((({ zpl: same, changes }) => [same, changes])(await offline.fix(zpl)), [zpl, []]);
});

test('what has no certain correction is only reported', async () => {
  for (const [zpl, id] of [
    ['^XA^FO40,40^BEN,80^FD1234567890129^FS^XZ', 'barcode_check_digit'], // the data could be wrong, or the digit
    ['^XA^DFE:A.ZPL^FS^FN1^FS^XZ^XA^DFE:B.ZPL^FS^FN1^FS^XZ^XA^XFE:C.ZPL^FS^XZ', 'format_missing'], // A or B
    ['^XA^FO40,40^A0N,40^FDx^FS^QQ^XZ', 'unknown_command'],
    ['^XA^POI^FO700,40^BY3^BCN,80^FDTEST-0042^FS^XZ', 'cut_off'], // turned, so its place is hard to tell
  ]) {
    const { zpl: same, changes, report } = await offline.fix(zpl);
    assert.deepEqual([same, changes], [zpl, []], id);
    assert.ok(
      report.findings.some((finding) => finding.id === id),
      `${id}: ${JSON.stringify(report.findings)}`
    );
  }
});

test('a correction never covers another field, or changes texts and data', async () => {
  const full = Array.from({ length: 22 }, (_, i) => `^FO40,${100 + i * 50}^A0N,40,40^FDLine ${i} with some words^FS`);
  const wide = '^FO420,300^BY3^BCN,100,Y,N,N^FDTEST-0042-1^FS';
  const { zpl } = await offline.fix(label(...full, wide));
  const dataOf = (text) => text.match(/\^FD[^^]*/g);
  assert.deepEqual(dataOf(zpl), dataOf(label(...full, wide)));
  assert.deepEqual(
    zpl.split('\n').slice(0, 24),
    label(...full, wide)
      .split('\n')
      .slice(0, 24)
  );
});

test('no place or size is changed if the layout still has a mistake then', async () => {
  // Nearly all of it is turned by mistake, and a smaller text would only hide that
  const { tasks } = JSON.parse(fs.readFileSync(path.join(__dirname, '../../benchmark/new-tasks.json'), 'utf8'));
  const { label: zpl } = tasks.find(({ id }) => id === 'courier-side-text');
  const { zpl: same, changes, report } = await offline.fix(zpl);
  assert.deepEqual([same, changes], [zpl, []]);
  assert.ok(report.findings.some(({ id }) => id === 'cut_off'));
});

test('the broken example is corrected', async () => {
  const file = path.join(__dirname, '../../examples/mcp/labels/before.zpl');
  const [[before, after]] = await corrects(fs.readFileSync(file, 'utf8'));
  assert.match(`${before} ${after}`, /^\^FO560,280 \^FO\d+,280$/);
});

test('the data of a barcode stays as it is, because a code in it can be meant', async () => {
  for (const field of ['^BY2^BCN,70,Y,N,N^FH^FDAB_4D20^FS', '^BQN,2,4^FH^FDQA,LOT_4D20^FS']) {
    const zpl = label(`^FO40,120${field}`);
    const { zpl: fixed, changes, report } = await offline.fix(zpl);
    assert.deepEqual([fixed, changes], [zpl, []]);
    assert.deepEqual(
      report.findings.map(({ id }) => id),
      ['hex_replaces_text']
    );
  }
});

test('a narrow print width stays, and no places are tried that are outside it', async () => {
  const file = path.join(__dirname, '../../benchmark/trial-5-tasks.json');
  const { label: zpl } = JSON.parse(fs.readFileSync(file, 'utf8')).tasks.find(({ id }) => id === 'spare-parts-parcel');
  const seen = [];
  const inspect = (text, options) => {
    seen.push(text);
    return offline.inspect(text, {}, options);
  };
  const { zpl: same, changes, report } = await offline.fix(zpl, {}, { inspect });
  assert.deepEqual([same, changes], [zpl, []]);
  assert.ok(seen.length <= 3, `${seen.length} checks`); // 39 before
  assert.equal(report.findings[0].id, 'print_width_narrow');
  assert.ok(report.findings.filter(({ id }) => id === 'cut_off').length > 5);
});

test('on a label that is narrower than the paper, fields move into its print width', async () => {
  const zpl =
    '^XA\n^PW406\n^FO20,20^A0N,30,30^FDBolts^FS\n^FO300,80^BY2^BCN,80,N^FDA-42^FS\n^FO330,200^A0N,30,30^FDShelf 12^FS\n^XZ';
  const changes = await corrects(zpl);
  assert.equal(changes.length, 2);
  const places = changes.map(([, after]) => Number(/^\^FO(\d+),/.exec(after)[1]));
  assert.ok(places[0] < 300 && places[1] < 330, String(places));
});

test('a block or barcode that cannot be corrected does not undo the other corrections', async () => {
  // There is no room for more height, and the barcode cannot move past the other edge
  const field = '^FO40,1150^A0N,40^TBN,250,40^FDKeep refrigerated at all times and do not freeze^FS';
  const { changes, report } = await offline.fix(label('^F040,120^A0N,30^FDText^FS', field));
  assert.deepEqual(
    changes.map(({ before }) => before),
    ['^F040,120']
  );
  assert.deepEqual(
    report.findings.map(({ id }) => id),
    ['text_block_too_low']
  );
});
