const test = require('node:test');
const assert = require('node:assert/strict');
const { Capacity } = require('../capacity');

test('command bytes do not make label capacity full before or after cancellation', () => {
  const usage = { copies: 0, bytes: 30, commandBytes: 30 };
  const capacity = new Capacity(
    { maxPendingBytes: 30, maxWaitingLabels: 5 },
    {
      countCopies: () => usage.copies,
      countBytes: () => usage.bytes,
      countControlBytes: () => usage.commandBytes,
    },
  );

  assert.equal(capacity.fits(30), true);
  assert.equal(capacity.isFull, false);

  usage.copies = 1;
  usage.bytes = 60;
  assert.equal(capacity.fits(1), false);
  assert.equal(capacity.isFull, true);

  usage.copies = 0;
  usage.bytes = 30;
  assert.equal(capacity.isFull, false);
});
