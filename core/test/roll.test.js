const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CORE_RADIUS, MAX_RADIUS, rollRadius } = require('../roll');

const radius = (left, { size = left, length = 6 } = {}) => rollRadius({ size, left, length });
const paperOf = (mm) => mm ** 2 - CORE_RADIUS ** 2; // proportional to the area of its side
const isClose = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} is not ${expected}`);

test('each label adds the same paper to a roll, whatever the size of the roll', () => {
  isClose(radius(100), Math.sqrt(20 ** 2 + (100 * 152.4 * 0.15) / Math.PI));
  isClose(paperOf(radius(200)), 2 * paperOf(radius(100)));
  isClose(radius(20, { size: 500 }), radius(20));
  isClose(radius(200, { length: 3 }), radius(100));
  assert.equal(radius(0, { size: 500 }), CORE_RADIUS);
  assert.equal(radius(0), CORE_RADIUS);
});

test('500 labels of 6 inches fill the printer, and a larger roll is drawn as large', () => {
  isClose(radius(500), MAX_RADIUS);
  isClose(radius(2000), MAX_RADIUS);
  isClose(paperOf(radius(1000, { size: 2000 })), paperOf(MAX_RADIUS) / 2);
  for (const left of [null, undefined]) assert.equal(radius(left), MAX_RADIUS);
});
