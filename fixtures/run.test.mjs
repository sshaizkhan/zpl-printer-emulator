import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { manifest, runCase } from './run.mjs';

const find = (id) => manifest.cases.find((fixture) => fixture.id === id);
const failures = ({ checks }) => checks.filter(({ result }) => result === 'failed');

/** A copy of a case with other expectations for its first label */
function change(id, expected) {
  const fixture = structuredClone(find(id));
  Object.assign(fixture.expected.labels[0], expected);
  return fixture;
}

test('every case has an ID of its own, and says what it proves and where its results come from', () => {
  const ids = manifest.cases.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  for (const { id, proves, baseline } of manifest.cases) {
    assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(proves && baseline, id);
  }
});

test('every case with a problem gives the reason', () => {
  for (const { id, reason, expected } of manifest.cases) {
    const isUnreadable = expected.labels.some(({ barcodes = [] }) => barcodes.some(({ decoded }) => decoded === null));
    if (expected.problems || expected.errors || isUnreadable) assert.ok(reason, id);
  }
});

test('a case does not see what an earlier one has stored', async () => {
  assert.equal((await runCase(find('stored-format-serial'))).result, 'passed');
  assert.equal((await runCase(find('stored-format-missing'))).result, 'passed');
});

test('a barcode that reads as something else fails, although its data in the ZPL is right', async () => {
  const [barcode] = find('line-beside-barcode').expected.labels[0].barcodes;
  const barcodes = [{ ...barcode, decoded: 'Code128 PACK-43' }];
  const result = await runCase(change('line-beside-barcode', { barcodes }));
  assert.equal(result.result, 'failed');
  assert.deepEqual(failures(result), [
    {
      name: 'decoded barcodes of label 1',
      result: 'failed',
      expected: ['Code128 PACK-43'],
      actual: ['Code128 PACK-42'],
    },
  ]);
});

test('a barcode that the reader does not know is not counted as read', async () => {
  const { result, checks } = await runCase(find('unsupported-barcode'));
  assert.equal(result, 'passed');
  assert.deepEqual(
    checks.filter((check) => check.result === 'unsupported').map(({ name }) => name),
    ['decoded msi of label 1']
  );
});

test('a label without its reference image fails, and is saved', async (t) => {
  const actual = fileURLToPath(new URL('labels/missing.actual.png', import.meta.url));
  t.after(() => rmSync(actual, { force: true }));
  const result = await runCase(change('line-beside-barcode', { reference: 'fixtures/labels/missing.png' }));
  assert.deepEqual(
    failures(result).map((check) => check.actual),
    ['There is no reference image fixtures/labels/missing.png. The label is in fixtures/labels/missing.actual.png']
  );
  assert.ok(existsSync(actual));
});

test('a label that looks different fails', async (t) => {
  const actual = fileURLToPath(new URL('labels/bins.actual.png', import.meta.url));
  t.after(() => rmSync(actual, { force: true }));
  const result = await runCase(change('line-beside-barcode', { reference: 'fixtures/labels/bins.png' }));
  assert.match(failures(result)[0].actual, /^\d+ dots differ from fixtures\/labels\/bins\.png/);
});

test('a variable without a value fails', async () => {
  const result = await runCase({ ...find('line-beside-barcode'), values: { code: 'PACK-42' } });
  assert.deepEqual(
    failures(result).map((check) => check.actual),
    ['There is no value for {{lineX}}']
  );
});
