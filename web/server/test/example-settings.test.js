const { test } = require('node:test');
const assert = require('node:assert/strict');
const { defaults } = require('../../../core');
const { playExamples } = require('../example-settings');
const { Printers } = require('../printers');

const BEFORE = { width: '4', height: '6', zplPaperOut: true };

/** Printers whose settings are saved in saved, and a function that connects a page to them. */
function start() {
  const nothing = { load: () => [], save() {}, remove() {} };
  const saved = [];
  const store = {
    defaults,
    files: nothing,
    waiting: nothing,
    load: () => ['a', 'b'].map((id) => ({ ...defaults, ...BEFORE, id, name: id, isOn: false })),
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
  for (const [printer] of saved) assert.deepEqual(sizeOf(printer), BEFORE); // for a server that is stopped now
  assert.equal(saved.at(-1)[0].density, '12');

  await send('example-end');
  assert.deepEqual(sizeOf(printers.first.settings), BEFORE);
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
