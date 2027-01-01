const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { test } = require('node:test');
const { PNG } = require('pngjs');
const { VirtualPrinter, defaults, fields, offline, readLabel } = require('..');

const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, '../../fixtures/tools.json'), 'utf8'));
const { zpl: BROKEN } = cases.find(({ id }) => id === 'shipping-broken');
const { zpl: FIXED } = cases.find(({ id }) => id === 'shipping-fixed');
const TEXT = '^XA^FO40,40^A0N,40,40^FDx^FS^XZ';
const CLOCK = '^XA^FO40,40^A0N,40,40^FC%^FD%Y-%m-%d %H:%M:%S^FS^XZ';

async function printAll(zpl, paper, options) {
  const { labels, errors } = await offline.listLabels(zpl, paper, options);
  const printed = [];
  for (const job of labels) printed.push({ job, ...(await offline.printLabel(job, paper, options)) });
  return { errors, printed };
}

async function imageOf(zpl, paper, options) {
  const { printed } = await printAll(zpl, paper, options);
  return printed[0].label.image;
}

for (const { id, proves, zpl, findings, errors, labels } of cases) {
  test(`${id}: ${proves}`, async () => {
    const found = await offline.check(zpl);
    assert.deepEqual(
      found.map((finding) => ({ ...finding, source: zpl.slice(finding.start, finding.end) })),
      findings
    );
    // The same as a printer finds that has just been switched on
    assert.deepEqual(found, await new VirtualPrinter({ ...defaults }).check(zpl));

    const result = await printAll(zpl);
    assert.deepEqual(result.errors, errors);
    const seen = [];
    for (const { job, label, errors: missing } of result.printed) {
      assert.deepEqual(missing, []);
      const { barcodes, unread } = await readLabel(label.image, label.fields);
      seen.push({
        copies: job.copies,
        texts: label.fields.filter(({ type }) => type === 'text').map(({ data }) => data),
        barcodes: barcodes.map(({ type, data }) => ({ type, data })),
        unread,
      });
    }
    assert.deepEqual(seen, labels);
  });
}

test('the broken and the corrected label differ in one field', () => {
  const changed = FIXED.split('\n').filter((line, i) => line !== BROKEN.split('\n')[i]);
  assert.deepEqual(changed, ['^FO120,280^BY3^BCN,120,Y,N,N^FD0012345678^FS']);
});

test('the image is the one that a printer prints', async () => {
  const printer = new VirtualPrinter({ ...defaults });
  const labels = [];
  printer.on('label', (label) => labels.push(label));
  await printer.receive(FIXED);
  const { printed } = await printAll(FIXED);
  assert.ok(printed[0].label.image.equals(labels[0].image));
  assert.deepEqual(printed[0].label.fields, labels[0].fields);
});

test('without paper settings, the label has 4 x 6 inches at 8 dots per mm', async () => {
  const sizeOf = async (paper) => {
    const { width, height } = PNG.sync.read(await imageOf(TEXT, paper));
    return [width, height];
  };
  assert.deepEqual(await sizeOf(), [812, 1218]);
  assert.deepEqual(await sizeOf({ density: '12', width: 50.8, height: 25.4, unit: '3' }), [600, 300]);
});

test('only valid paper is accepted', async () => {
  for (const [paper, message] of [
    [{ density: 10 }, /density must be 6, 8, 12 or 24/],
    [{ width: 0 }, /width must be a number above 0/],
    [{ height: 40 }, /height must be above 0 and at most 39 inches/],
    [{ path: '/tmp' }, /no paper setting path/],
    [{ labelaryUrl: 'http://127.0.0.1' }, /no paper setting labelaryUrl/],
  ]) {
    await assert.rejects(offline.check(TEXT, paper), message);
    await assert.rejects(offline.listLabels(TEXT, paper), message);
  }
});

test('nothing stays for the next call', async () => {
  const before = { found: await offline.check(FIXED), image: await imageOf(FIXED) };
  const states = [
    '^XA^PW200^LL100,Y^LH300,300^CFA,90^CI13^MNN^JUS^XZ', // settings for later labels
    '^XA^CC!!CD;!XZ', // prefixes
    '^XA^DFE:SHIP.ZPL^FS^FO1,1^A0N,9^FN1^FS^XZ~DGE:LOGO.GRF,2,1,FFFF', // stored files
    '~PP^XA^FO9,9^A0N,30^FDwaits^FS^PQ9^XZ', // a pause with labels in the queue
  ];
  for (const zpl of states) {
    await offline.check(zpl);
    await printAll(zpl);
    assert.deepEqual(await offline.check(FIXED), before.found, zpl);
    const { errors, printed } = await printAll(FIXED);
    assert.deepEqual(errors, [], zpl);
    assert.equal(printed.length, 1, zpl);
    assert.ok(printed[0].label.image.equals(before.image), zpl);
  }
  const recall = '^XA^XFE:SHIP.ZPL^FS^FN1^FDx^FS^XZ^XA^FO9,9^XGE:LOGO.GRF^FS^XZ';
  assert.deepEqual((await offline.listLabels(recall)).errors, [
    'The format E:SHIP.ZPL is not stored',
    'The graphic E:LOGO.GRF is not stored',
  ]);
  assert.equal((await offline.check(recall)).length, 2);
});

test('calls at the same time do not mix their paper or time', async () => {
  const runs = [
    [undefined, '2026-01-31T14:30:00'],
    [{ density: '12' }, '2027-02-28T01:02:03'],
    [{ width: '2', height: '1' }, '2028-02-29T23:59:59'],
  ];
  const alone = [];
  for (const [paper, time] of runs) alone.push(await imageOf(CLOCK, paper, { time }));
  const together = await Promise.all(runs.map(([paper, time]) => imageOf(CLOCK, paper, { time })));
  together.forEach((image, i) => assert.ok(image.equals(alone[i]), `run ${i}`));
});

test('a given time is printed as it is', async () => {
  const time = '2026-01-31T14:30:00';
  const image = await imageOf(CLOCK, undefined, { time });
  assert.ok(image.equals(await imageOf('^XA^FO40,40^A0N,40,40^FD2026-01-31 14:30:00^FS^XZ')));
  for (const wrong of ['2026-02-30T00:00:00', '2026-01-31', `${time}Z`, '', null]) {
    await assert.rejects(offline.listLabels(CLOCK, undefined, { time: wrong }), /time must be/);
  }
});

test('each copy has its serial number', async () => {
  const { labels } = await offline.listLabels('^XA^FO40,40^A0N,40,40^SN008,1,Y^FS^PQ3^XZ');
  const textOf = async (copy) => (await offline.printLabel(labels[0], undefined, { copy })).label.fields[0].data;
  assert.deepEqual([await textOf(1), await textOf(3)], ['008', '010']);
  for (const copy of [0, 4, 1.5, '1']) {
    await assert.rejects(
      offline.printLabel(labels[0], undefined, { copy }),
      /copy must be a whole number between 1 and 3/
    );
  }
});

test('ZPL cannot start the printing of labels that are only listed', async () => {
  const { labels } = await offline.listLabels(`${TEXT}~PS${TEXT}`);
  assert.equal(labels.length, 2);
  // ~JA cancels what waits, and at this moment everything does
  assert.equal((await offline.listLabels(`${TEXT}~JA${TEXT}`)).labels.length, 1);
});

test('what cannot be printed is told', async () => {
  const graphic = await printAll('^XA^FO9,9^XGR:NO.GRF^FS^XZ');
  assert.deepEqual(graphic.errors, ['The graphic R:NO.GRF is not stored']);
  assert.equal(graphic.printed[0].label, null);
  assert.deepEqual(graphic.printed[0].errors, ['This ZPL prints nothing']);

  const [barcode] = (await printAll(`^XA^FO9,9^A0N,30^FDx^FS^FO9,50^BEN,50^FDabc^FS^XZ`)).printed;
  assert.deepEqual(
    barcode.label.fields.map(({ data }) => data),
    ['x']
  );
  assert.match(barcode.errors[0], /^The barcode \^BE is not printed: /);

  assert.deepEqual((await offline.listLabels('^XA^FO9,9^FDx^FS')).errors, [
    'A label without ^XZ at its end is not printed',
  ]);
});

test('a missing format is only a warning if it can be stored elsewhere', async () => {
  const { zpl } = cases.find(({ id }) => id === 'missing-format');
  const severities = async (options) => (await offline.check(zpl, {}, options)).map(({ severity }) => severity);
  assert.deepEqual(await severities(), ['error']);
  assert.deepEqual(await severities({ isAlone: true }), ['warning']);
});

test('nothing listens or connects, also with LABELARY_URL', async (t) => {
  const refuse = () => {
    throw new Error('The network was used');
  };
  process.env.LABELARY_URL = 'http://127.0.0.1:1';
  t.after(() => delete process.env.LABELARY_URL);
  t.mock.method(net.Server.prototype, 'listen', refuse);
  t.mock.method(net.Socket.prototype, 'connect', refuse);
  t.mock.method(globalThis, 'fetch', refuse);
  assert.deepEqual(await offline.check(FIXED), []);
  assert.equal((await printAll(FIXED)).printed[0].errors.length, 0);
});

test('the size of each image is told before it is drawn, and can refuse it', async () => {
  const sizes = [];
  const beforeRender = (size) => sizes.push(size);
  const { labels } = await offline.listLabels(`^XA^FO1,1^FDx^FS^ISR:A.GRF,N^XZ${TEXT}`, {}, { beforeRender });
  assert.deepEqual(sizes, [{ width: 812, height: 1218 }]); // that of ^IS

  const long = await offline.listLabels('^XA^MNN^LL2000^FO1,1^FDx^FS^XZ', { density: 12 });
  await offline.printLabel(long.labels[0], { density: 12 }, { beforeRender });
  assert.deepEqual(sizes[1], { width: 1200, height: 2000 });

  const refuse = () => {
    throw new Error('Too large');
  };
  const { label, errors } = await offline.printLabel(labels[0], {}, { beforeRender: refuse });
  assert.deepEqual([label, errors], [null, ['Too large']]);
});

test('a label is completed without drawing it', async () => {
  const sizes = [];
  const beforeRender = (size) => sizes.push(size);
  const zpl = '^XA^LH10,20^XZ^XA^FT50,90^A0N,30^FDone^FS^FT^A0N,30^FDtwo^FS^XZ';
  const { labels } = await offline.listLabels(zpl);
  const { zpl: complete, placed } = await offline.completeLabel(labels[0], undefined, { beforeRender });
  assert.match(complete, /^\^XA\^LH10,20\^FT50,90.*\^FT\^A0N,30\^FDtwo/);
  assert.deepEqual(sizes, [{ width: 812, height: 1218 }]);
  // It goes on where the printed label does
  const { label } = await offline.printLabel(labels[0]);
  assert.deepEqual(fields(placed), label.fields);
  assert.ok(label.fields[1].x > 50);
  const refuse = () => {
    throw new Error('too large');
  };
  await assert.rejects(offline.completeLabel(labels[0], undefined, { beforeRender: refuse }), /too large/);
});
