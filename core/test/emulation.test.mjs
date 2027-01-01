import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EXAMPLES } from '../../web/client/src/examples/index.js';
import commands from '../check/commands.js';
import emulation from '../check/emulation.js';

const { EMULATED, LIMITS } = emulation;
const names = new Set(commands.describeCommands().map(({ name }) => name));

test('the emulated commands exist, and so do those with a limit', () => {
  for (const name of [...EMULATED, ...Object.keys(LIMITS)]) assert.ok(names.has(name), name);
});

test('every command with an example or in the tables of the README is emulated', () => {
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  const tables = readme.split('\n').filter((line) => line.startsWith('| '));
  const named = tables.flatMap((line) => [...line.matchAll(/\[`([\^~][A-Z\d@]+)`\]/g)].map(([, name]) => name));
  assert.ok(named.length > 80);
  for (const name of [...named, ...EXAMPLES.map(({ command }) => command)]) {
    if (names.has(name)) assert.ok(EMULATED.has(name), name);
  }
});
