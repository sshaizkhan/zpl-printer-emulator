const { test } = require('node:test');
const assert = require('node:assert/strict');
const { defaults } = require('../../../core');
const { playExamples } = require('../example-settings');
const { Printers } = require('../printers');

const BEFORE = { width: '4', height: '6', zplPaperOut: true };

/** Printers whose settings are saved in saved, and a function that connects a page to them. */
function start(settings) {
  const nothing = { load: () => [], save() {}, remove() {} };
  const saved = [];
  const store = {
    defaults,
    files: nothing,
    waiting: nothing,
    load: () => ['a', 'b'].map((id) => ({ ...defaults, ...BEFORE, ...settings, id, name: id, isOn: false })),
    save: (printers) => saved.push(structuredClone(printers)),
  };
  const printers = new Printers({ store, broadcast() {} });
  let lastId = 0;
  const connect = () => {
    const handlers = {};
    playExamples({ id: ++lastId, on: (event, handler) => (handlers[event] = handler) }, printers);
    return (event, ...args) => new Promise((resolve) => handlers[event](...args, resolve));
  };
  return { printers, saved, connect };
}

async function leave(send) {
  send('disconnect');
  await new Promise(setImmediate); // nobody gets an answer
}

const sizeOf = ({ width, height, zplPaperOut }) => ({ width, height, zplPaperOut });

test('an example that ends puts back what it has changed, and nothing else', async () => {
  const { printers, saved, connect } = start();
  const send = connect();
  assert.deepEqual(await send('example-settings', 'a', { zplPaperOut: false }), { error: undefined });
  await send('example-settings', 'a', { height: '2' });
  await send('example-settings', 'a', { height: '3' });
  await printers.first.configure({ density: '12', zplHeadOpen: true, height: '5' });
  assert.deepEqual(sizeOf(printers.first.settings), { width: '4', height: '5', zplPaperOut: false });
  // For a server that is stopped now
  for (const [printer] of saved.slice(0, -1)) assert.deepEqual(sizeOf(printer), BEFORE);
  assert.deepEqual(sizeOf(saved.at(-1)[0]), { ...BEFORE, height: '5' });
  assert.equal(saved.at(-1)[0].density, '12');

  await send('example-end');
  assert.deepEqual(sizeOf(printers.first.settings), { ...BEFORE, height: '5' });
  assert.deepEqual([printers.first.settings.density, printers.first.settings.zplHeadOpen], ['12', true]);
  await printers.first.configure({ height: '1' });
  await send('example-end'); // has nothing to do
  assert.equal(printers.first.settings.height, '1');
  assert.equal(saved.at(-1)[0].height, '1');
});

test('a page that is gone ends its example, but not that of another page', async () => {
  const { printers, connect } = start();
  const [one, two] = [connect(), connect()];
  const [a, b] = printers.list;
  await one('example-settings', 'a', { height: '2' });
  await two('example-settings', 'a', { height: '3', width: '1' });
  await two('example-settings', 'b', { height: '7' });
  await leave(one);
  assert.deepEqual([a.settings.height, b.settings.height], ['3', '7']);
  await leave(two);
  assert.deepEqual(sizeOf(a.settings), BEFORE);
  assert.deepEqual(sizeOf(b.settings), BEFORE);
});

test('an example that starts while another one ends does not count what is still changed', async () => {
  const { printers, connect } = start();
  const [one, two] = [connect(), connect()];
  await one('example-settings', 'a', { height: '2' });
  await Promise.all([one('example-end'), two('example-settings', 'a', { height: '3' })]);
  assert.equal(printers.first.settings.height, '3');
  await two('example-end');
  assert.deepEqual(sizeOf(printers.first.settings), BEFORE);
});

test('a printer can be removed during an example, and mistakes are answered', async () => {
  const { printers, saved, connect } = start();
  const send = connect();
  await send('example-settings', 'b', { height: '2' });
  await send('example-settings', 'a', { height: '2' });
  printers.remove('b');
  assert.match((await send('example-settings', 'b', { height: '3' })).error, /not found/);
  assert.match((await send('example-settings', 'a', { tcpDelay: 'x' })).error, /tcpDelay/);
  assert.ok((await send('example-settings', 'a', null)).error);
  await leave(send);
  assert.deepEqual(sizeOf(printers.first.settings), BEFORE);
  assert.deepEqual(
    saved.at(-1).map(({ id }) => id),
    ['a']
  );
});

test('what somebody else changes during an example stays, and is saved', async () => {
  const { printers, saved, connect } = start({ zplPaperOut: false, height: '1' });
  const send = connect();
  const { first } = printers;
  await send('example-settings', 'a', { width: '2', height: '1', zplPaperOut: true });
  await first.configure({ zplPaperOut: true, width: '3' }); // also what the example has set already
  assert.deepEqual(sizeOf(saved.at(-1)[0]), { width: '3', height: '1', zplPaperOut: true });
  await send('example-end');
  assert.deepEqual(sizeOf(first.settings), { width: '3', height: '1', zplPaperOut: true });

  // One that is refused changes nothing, and one after the other counts, also of the example
  await send('example-settings', 'a', { width: '2', density: '12' });
  await assert.rejects(first.configure({ width: '99' }));
  await Promise.all([first.configure({ density: '6' }), send('example-settings', 'a', { density: '24' })]);
  await send('example-end');
  assert.deepEqual([first.settings.width, first.settings.density], ['3', '6']);
  assert.deepEqual([saved.at(-1)[0].width, saved.at(-1)[0].density], ['3', '6']);
});

test('a size that somebody else changes keeps its unit', async () => {
  const { printers, connect } = start({ width: '100', height: '150', unit: '3' });
  const send = connect();
  const { settings } = printers.first;
  const size = () => [settings.width, settings.height, settings.unit];
  await send('example-settings', 'a', { width: '4', height: '2', unit: '1' });
  await printers.first.configure({ width: '3' });
  await send('example-end');
  assert.deepEqual(size(), ['3', '2', '1']);
});

test('a fault of a scenario stays after an example', async () => {
  const { printers, saved, connect } = start({ zplPaperOut: false });
  const send = connect();
  await send('example-settings', 'a', { zplPaperOut: false, zplHeadOpen: false });
  printers.first.runScenario({ version: 1, steps: [{ after: 1, set: { zplPaperOut: true } }] });
  while (printers.first.scenario.state === 'running') await new Promise(setImmediate);
  assert.equal(printers.first.settings.zplPaperOut, true);
  await send('example-end');
  assert.equal(printers.first.settings.zplPaperOut, true);
  assert.equal(saved.at(-1)[0].zplPaperOut, true);
});

test('a profile that an example sets takes nothing along', async () => {
  const { printers, connect } = start();
  const send = connect();
  const before = structuredClone(printers.first.settings);
  await send('example-settings', 'a', { profile: 'generic-300dpi' });
  assert.equal(printers.first.settings.density, '12');
  await send('example-end');
  assert.deepEqual(printers.first.settings, before);
});

test('settings of an older version that are refused now are put back', async () => {
  const old = { width: '16', height: 40, unit: 'mm' };
  const { printers, saved, connect } = start({ ...old, zplPaperOut: false });
  const { settings } = printers.first;
  const before = structuredClone(settings);
  const send = connect();
  await send('example-settings', 'a', { width: '4', height: '2', unit: '1', density: '8' });
  await send('example-settings', 'a', { zplPaperOut: true });
  assert.deepEqual(await send('example-end'), { error: undefined });
  assert.deepEqual(settings, before);
  assert.deepEqual(saved.at(-1)[0], before);

  // Another client can do the same, as pytest does with --zpl-attach
  await printers.first.configure({ ...before, name: 'New' });
  await printers.first.configure({ width: 3, height: 1, unit: '1' });
  await printers.first.configure(before);
  assert.deepEqual(settings, before);
  await assert.rejects(printers.first.configure({ width: '17' }), /at most 15 inches/);
});
