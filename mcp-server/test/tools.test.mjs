/** Calls the tools of the built server, and compares their answers with the core and the fixtures. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import core from '../../core/index.js';
import { ask, withServer } from './client.mjs';

const { offline, readLabel } = core;
const BUILT = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const { cases } = JSON.parse(readFileSync(new URL('../../fixtures/tools.json', import.meta.url), 'utf8'));
const zplOf = (wanted) => cases.find(({ id }) => id === wanted).zpl;
const BARCODE = zplOf('barcode');
const CODE = { type: 'code128', data: '0012345678' };
const QR = '^XA^FO40,40^BQN,2,5^FDMA,https://example.com/0042^FS^XZ';

const withTools = (use) => withServer({ args: [BUILT] }, (client) => use((name, args) => ask(client, name, args)));
const toolTest = (title, use) => test(title, { timeout: 60000 }, () => withTools(use));
const resultsOf = ({ result }) => result.expected.map((barcode) => barcode.result);

toolTest('the fixtures have the same answers as in core', async (call) => {
  for (const { id, zpl, findings, labels } of cases) {
    const { result: checked } = await call('validate_label', { zpl });
    const { contract, verdict, labels: count, notAsked, ...rest } = checked;
    assert.equal(contract, 1);
    assert.equal(count, labels.length, id);
    assert.deepEqual(rest, await offline.inspect(zpl), id);
    assert.deepEqual(
      rest.findings.map(({ id: _, ...finding }) => ({ ...finding, source: zpl.slice(finding.start, finding.end) })),
      findings,
      id
    );
    if (!findings.length) assert.equal(verdict, rest.skippedCount ? 'incomplete' : 'clean', id);
    else assert.equal(verdict, findings.some(({ severity }) => severity === 'error') ? 'errors' : 'warnings', id);

    for (const [i, { copies, barcodes, unread }] of labels.entries()) {
      const { result, png } = await call('render_label', { zpl, label: i + 1 });
      assert.deepEqual([result.status, result.copies, result.blank], ['rendered', copies, false], id);
      const { result: scanned } = await call('scan_barcodes', { zpl, label: i + 1 });
      assert.deepEqual(
        scanned.barcodes.map(({ type, data }) => ({ type, data })),
        barcodes,
        id
      );
      assert.deepEqual(scanned.unread, unread, id);
      assert.equal(scanned.verdict, 'not_checked');
      // What is read from the returned image is what the scan has told
      const again = await readLabel(png, unread.length ? [] : barcodes);
      assert.deepEqual(again.barcodes, scanned.barcodes, id);
    }
  }
});

toolTest('the verdict of a check', async (call) => {
  const verdictOf = async (zpl, options) => (await call('validate_label', { zpl, ...options })).result.verdict;
  assert.equal(await verdictOf(BARCODE), 'clean');
  assert.equal(await verdictOf('^XA^FO9,9^A0N,30^FDx^FS^QQ^XZ'), 'errors');
  assert.equal(await verdictOf(zplOf('clipped-field')), 'warnings');
  assert.equal(await verdictOf(zplOf('unsupported-barcode')), 'incomplete');
  const missing = zplOf('missing-format');
  assert.equal(await verdictOf(missing), 'errors');
  assert.equal(await verdictOf(missing, { formatsElsewhere: true }), 'warnings');
});

toolTest('a check tells how many findings it leaves out', async (call) => {
  const { result, text } = await call('validate_label', { zpl: `^XA${'^QQ'.repeat(150)}^XZ` });
  assert.deepEqual([result.findings.length, result.counts.error, result.omitted.error], [100, 150, 50]);
  assert.match(text, /^Verdict: errors\. 0 labels, 150 errors, 0 warnings\./);
  assert.match(text, /\n130 more are not in this text\.$/);
});

toolTest('a label is drawn in its size, and only its picture has the image', async (call) => {
  const { result, text, png } = await call('render_label', {
    zpl: BARCODE,
    paper: { width: 50.8, height: 25.4, unit: 'mm', density: 12 },
  });
  assert.deepEqual(result, {
    contract: 1,
    status: 'rendered',
    labels: 1,
    label: 1,
    copies: 1,
    copy: 1,
    width: 600,
    height: 300,
    density: 12,
    blank: false,
    problems: [],
  });
  assert.equal(text, 'Label 1 of 1, copy 1 of 1: 600 x 300 dots at 12 dots per mm.');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [600, 300]);
});

toolTest('without an image, the answer tells why', async (call) => {
  const several = zplOf('several-labels');
  for (const [args, status, pattern] of [
    [{ zpl: '^XA^PW406^XZ' }, 'nothing_to_print', /no label to print/],
    [{ zpl: '^XA^FO9,9^FDx^FS' }, 'nothing_to_print', /Problem: A label without \^XZ/],
    [{ zpl: several, label: 3 }, 'label_not_found', /There is no label 3\. The ZPL has 2/],
    [{ zpl: several, label: 2, copy: 3 }, 'label_not_found', /There is no copy 3 of label 2\. It has 2/],
    [{ zpl: '^XA^FO9,9^XGR:NO.GRF^FS^XZ' }, 'not_rendered', /cannot be drawn\.\nProblem: The graphic R:NO\.GRF/],
  ]) {
    const { result, text, png } = await call('render_label', args);
    assert.deepEqual([result.status, result.width, result.blank, png], [status, null, null, undefined]);
    assert.match(text, pattern);
    const { result: scanned } = await call('scan_barcodes', { ...args, expected: [CODE] });
    assert.deepEqual([scanned.verdict, scanned.expected[0].result], ['incomplete', 'skipped']);
  }
  const { result, text } = await call('render_label', { zpl: '^XA^FO9999,9^A0N,30^FDx^FS^XZ' });
  assert.deepEqual([result.status, result.blank], ['rendered', true]);
  assert.match(text, /Nothing is black on it/);
});

toolTest('a given time and the copies are drawn', async (call) => {
  const clock = '^XA^FO40,40^A0N,40,40^FC%^FD%Y-%m-%d %H:%M^FS^XZ';
  const draw = async (args) => (await call('render_label', args)).png;
  const image = await draw({ zpl: clock, time: '2026-01-31T14:30:00' });
  assert.ok(image.equals(await draw({ zpl: '^XA^FO40,40^A0N,40,40^FD2026-01-31 14:30^FS^XZ' })));
  await assert.rejects(draw({ zpl: clock, time: '2026-02-30T00:00:00' }), /invalid_arguments: time: must be a date/);
  const serial = zplOf('several-labels');
  const copies = await Promise.all([1, 2].map((copy) => draw({ zpl: serial, label: 2, copy })));
  assert.ok(!copies[0].equals(copies[1]));
});

toolTest('a Code 128 and a QR code are read at two densities', async (call) => {
  for (const density of [8, 12]) {
    for (const [zpl, expected] of [
      [BARCODE, CODE],
      [QR, { type: 'qrcode', data: 'https://example.com/0042' }],
    ]) {
      const { result } = await call('scan_barcodes', { zpl, paper: { density }, expected: [expected] });
      assert.equal(result.verdict, 'matched', `${expected.type} at ${density}`);
    }
  }
});

toolTest('only what was read from the image can match', async (call) => {
  const scan = (zpl, expected) => call('scan_barcodes', { zpl, expected });
  const covered = BARCODE.replace('^XZ', '^FO90,30^GB20,100,20^FS^XZ');
  for (const [zpl, expected, results, verdict] of [
    [covered, [CODE], ['unreadable'], 'failed'],
    [zplOf('shipping-broken'), [CODE], ['unreadable'], 'failed'],
    [zplOf('shipping-fixed'), [CODE], ['matched'], 'matched'],
    [BARCODE, [{ data: '0012345678' }], ['matched'], 'matched'],
    [BARCODE, [{ data: '12345678' }], ['mismatched'], 'failed'], // the zeros count
    [BARCODE, [{ type: 'qrcode', data: '0012345678' }], ['mismatched'], 'failed'],
    [BARCODE, [{ type: 'qrcode', data: 'x' }], ['missing'], 'failed'],
    [BARCODE, [CODE, CODE], ['matched', 'missing'], 'failed'], // it is there once
    [BARCODE, [{ data: 'x' }, CODE], ['missing', 'matched'], 'failed'],
    [zplOf('unsupported-barcode'), [{ type: 'msi', data: '123456' }], ['unsupported'], 'incomplete'],
    [zplOf('unsupported-barcode'), [{ type: 'msi', data: '999' }], ['missing'], 'failed'],
    [BARCODE, [], [], 'not_checked'],
  ]) {
    const answer = await scan(zpl, expected);
    assert.deepEqual([resultsOf(answer), answer.result.verdict], [results, verdict], JSON.stringify(expected));
  }
  const twice = BARCODE.replace('^XZ', '^FO40,300^BY2^BCN,80,N^FD0012345678^FS^XZ');
  assert.equal((await scan(twice, [{ data: '0012345678' }, CODE])).result.verdict, 'matched');
  await assert.rejects(scan(BARCODE, [{ type: 'code127', data: 'x' }]), /must be one of .*code128/);
});

toolTest('calls at the same time do not mix their labels', async (call) => {
  const codes = ['0001', '0002', '0003', '0004'];
  const answers = await Promise.all(
    codes.map((data) =>
      call('scan_barcodes', { zpl: BARCODE.replace('0012345678', data), expected: [{ type: 'code128', data }] })
    )
  );
  for (const { result } of answers) assert.equal(result.verdict, 'matched');
});
