// What happens with data that is due, for given prefixes and room: no clock, and no connection
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decide } = require('../admission');
const { Capacity } = require('../capacity');
const { commandBytes } = require('../framing');
const { Prefixes } = require('../prefixes');

const LABEL = '^XA^FO10,10^A0N,24^FDabc^FS^XZ'; // 30 bytes

const withPrefixes = (change = '') => {
  const prefixes = new Prefixes();
  prefixes.normalize(change);
  return prefixes;
};

// used: the bytes of labels that wait in a printer for 30
function decideFor(zpl, { used = 0, change, ...options } = {}) {
  const counts = { countCopies: () => 0, countBytes: () => used };
  const capacity = new Capacity({ maxPendingBytes: 30, maxWaitingLabels: 0 }, counts);
  const { verdict, length } = decide(Buffer.from(zpl), { prefixes: withPrefixes(change), capacity, ...options });
  return [verdict, length];
}

test('what is complete is accepted, and what is not waits', () => {
  assert.deepEqual(decideFor(LABEL), ['accept', 30]);
  assert.deepEqual(decideFor(`${LABEL}~HS`), ['accept', 33]);
  assert.deepEqual(decideFor(LABEL.slice(0, 20)), ['wait', 0]);
  assert.deepEqual(decideFor('~H'), ['wait', 0]);
  assert.deepEqual(decideFor('~HS^XA^FD'), ['accept', 3]);
  assert.deepEqual(decideFor('/XA/FDx/FS/XZ/XA', { change: '^CC/' }), ['accept', 13]);
});

test('a full printer accepts commands up to the first label, and refuses that', () => {
  assert.deepEqual(decideFor(`~JA${LABEL}`, { used: 30 }), ['accept', 3]);
  assert.deepEqual(decideFor(`${LABEL}~JA`, { used: 30 }), ['refuse', 30]);
  assert.deepEqual(decideFor(LABEL.slice(0, 24), { used: 30 }), ['refuse', 0]);
  assert.deepEqual(decideFor(LABEL + LABEL), ['accept', 30]);
});

test('what prints nothing is also accepted by a full printer', () => {
  for (const zpl of ['^XA^CT+^XZ', '^XA^MMP^LL400^XZ', '^XA^DFR:A.ZPL^FO9,9^FDx^FS^XZ', '~DGR:A.GRF,1,1,FF']) {
    assert.deepEqual(decideFor(zpl, { used: 30 }), ['accept', zpl.length], zpl);
    assert.deepEqual(decideFor(zpl + LABEL, { used: 30 }), ['accept', zpl.length], zpl);
  }
  assert.deepEqual(decideFor('^XA^DFR:A.ZPL^FO9,9^FD', { used: 30 }), ['wait', 0]);
});

test('at the end of the input, the printer gets what is incomplete, unless it was full', () => {
  assert.deepEqual(decideFor('^XA^FDx', { isEnd: true }), ['accept', 7]);
  assert.deepEqual(decideFor('^XA^FDx', { isEnd: true, isRefused: true }), ['ignore', 0]);
  assert.deepEqual(decideFor(`~HS${LABEL.slice(0, 9)}`, { isEnd: true, isRefused: true }), ['accept', 3]);
});

test('commands count wherever they are, but not within a label', () => {
  const count = (zpl, change) => commandBytes(Buffer.from(zpl), withPrefixes(change));
  assert.equal(count(`~HS${LABEL}~HS~JA`), 9);
  assert.equal(count('^XA^FD~HS~HS^FS^XZ'), 0);
  assert.equal(count('^XA^FD~HS'), 0);
  assert.equal(count(`${LABEL}~H`), 2);
  assert.equal(count('+HS+HS', '^CT+'), 6);
  assert.equal(count('+HS+HS'), 0);
  assert.equal(count('~HS'.repeat(1000)), 1024);
  assert.equal(count('POST / HTTP/1.1\r\n\r\n~HS'), 0);
});
