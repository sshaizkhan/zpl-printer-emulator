import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { commandAt, complete, explain, parametersAt } from '../src/language.mjs';
import { toPrinter, withSize } from '../src/settings.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));

// | is the caret
const at = (find, marked) => find(marked.replace('|', ''), marked.indexOf('|'));

test('a list of commands opens after ^ or ~', () => {
  const { start, commands } = at(complete, '^XA\n^F|');
  assert.equal(start, 4);
  assert.ok(commands.some(({ name, label }) => name === '^FO' && label));
  assert.ok(commands.every(({ name }) => name.startsWith('^')));
  assert.ok(at(complete, '~|').commands.every(({ name }) => name.startsWith('~')));
  assert.equal(at(complete, '^FO50|'), null);
  assert.equal(at(complete, 'text|'), null);
});

test('commands are explained', () => {
  assert.match(explain('^GB'), /\^GBw,h,t,c,r.*graphics\.md#box/s);
  assert.match(explain('^PR'), /programming guide/);
  assert.equal(explain('^QQ'), null);
  assert.deepEqual(at(commandAt, '^XA^F|O50,50'), { name: '^FO', start: 3, end: 6 });
  assert.equal(at(commandAt, '^XA^FO50,|50'), undefined);
});

test('the parameter at the caret is found', () => {
  const { label, parameters, active } = at(parametersAt, '^FO9,9^GB700,2|00,4^FS');
  assert.match(label, /^\^GBwidth, height, /);
  assert.equal(label.slice(...parameters[active].range), 'height');
  assert.equal(at(parametersAt, '^FD12,3|4^FS'), null);
  assert.equal(at(parametersAt, '^FO1,2\n\n|'), null);
});

test('a size from the preview or the settings can be incomplete or wrong', () => {
  const size = { width: 4, height: 6, unit: 'in', density: 8, sizeFromZpl: true };
  assert.deepEqual(withSize(size, undefined), size);
  assert.deepEqual(withSize(size, { width: 'x', height: -1, unit: 'ft', density: 9, sizeFromZpl: 'no' }), size);
  assert.deepEqual(withSize(size, { width: 50, unit: 'mm', density: 12 }), {
    ...size,
    width: 50,
    unit: 'mm',
    density: 12,
  });
  assert.deepEqual(toPrinter(size), { width: '4', height: '6', unit: '1', density: '8', sizeFromZpl: true });
});

test('the colors have valid expressions, and snippets have no mistakes', () => {
  const { patterns, repository } = read('syntaxes/zpl.tmLanguage.json');
  for (const { match, begin, end } of [...patterns, ...Object.values(repository)]) {
    for (const source of [match, begin, end]) if (source) new RegExp(source.replace('(?i)', ''), 'i');
  }
  for (const { body, description } of Object.values(read('snippets.json'))) assert.ok(body.length && description);
});
