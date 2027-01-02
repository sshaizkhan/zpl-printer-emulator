/** Tests what write_labels tells of labels that were not checked, without waiting until the time is over. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeLabels } from '../src/tools/write-labels.mjs';

const DONE = /nothing is left to do/;

/** The answer for a result of core/compose */
async function answer(result) {
  const composed = { zpl: '^XA^XZ', labels: 100, findings: [], skipped: [], unchecked: 0, ...result };
  const printer = { compose: async () => composed };
  return writeLabels.run({ layout: 'A', paper: '4x6in 203dpi' }, { printer });
}

test('the work is only done if all labels were checked', async () => {
  assert.match((await answer({})).text, DONE);
  const finding = { label: 2, id: 'cut_off', message: 'It is cut off' };
  const part = { label: 3, check: 'scan', reason: 'too_large', message: 'It is too large' };
  for (const [unchecked, range] of [
    [41, /Labels 60 to 100 are not checked/],
    [1, /Label 100 is not checked/],
    [100, /Labels 1 to 100 are not checked/],
  ]) {
    for (const more of [{}, { findings: [finding] }, { skipped: [part] }]) {
      const { text, result } = await answer({ unchecked, ...more });
      assert.match(text, range);
      assert.match(text, /To check/);
      assert.doesNotMatch(text, DONE);
      assert.equal(result.unchecked, unchecked);
      assert.equal(text.includes('cut off'), !!more.findings);
      assert.equal(text.includes('too large'), !!more.skipped);
    }
  }
  for (const more of [{ findings: [finding] }, { skipped: [part] }])
    assert.doesNotMatch((await answer(more)).text, DONE);
});
