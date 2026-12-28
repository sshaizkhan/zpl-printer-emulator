const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const { after, before, beforeEach, test } = require('node:test');
const { ZplPrinter } = require('zpl-printer-client');
const { createShop } = require('../src/shop');

const ORDER = {
  order: 'BK-10482',
  recipient: { name: 'Zoë Lindström', street: 'Kungsgatan 44, 3rd floor', city: '411 15 Göteborg', country: 'SWEDEN' },
  weights: [2.4],
};

// Set where the emulator is not on this machine, such as in GitLab CI
const { ZPL_PRINTER_URL: url = 'http://127.0.0.1:4000' } = process.env;

let printer; // the emulator
let shop;

before(async () => {
  await new ZplPrinter(url).ready();
  printer = await ZplPrinter.create(url, { name: 'Shipping', width: '4', height: '6' });
  const { port } = await printer.config();
  const { hostname: host } = new URL(url);
  shop = createShop({ printer: { host, port: Number(port) }, firstSerial: 1001 }).listen(0, '127.0.0.1');
  await once(shop, 'listening');
});
beforeEach(async () => {
  await printer.clearFaults();
  await printer.clear();
});
after(async () => {
  shop?.close();
  await printer?.remove();
});

async function ship(order) {
  const response = await fetch(`http://127.0.0.1:${shop.address().port}/shipments`, {
    method: 'POST',
    body: JSON.stringify(order),
  });
  return { status: response.status, body: await response.json() };
}

test('the label looks as designed', async () => {
  const { status, body } = await ship(ORDER);

  assert.equal(status, 201);
  const label = await printer.waitForLabel({ text: 'BK-10482' });
  assert.deepEqual(body.parcels, ['340123450000010016']);
  await label.matchReference(path.join(__dirname, 'labels', 'shipping-label.png'));
});

test('every parcel gets a label with a code of its own', async () => {
  const { body } = await ship({ ...ORDER, weights: [2.4, 11, 0.8] });

  const labels = await printer.waitForLabels(3);
  assert.deepEqual(
    labels.map(({ texts }) => texts.find((text) => /^\d\/\d$/.test(text))),
    ['1/3', '2/3', '3/3']
  );
  assert.equal(new Set(body.parcels).size, 3);
  // What a scanner reads must be the number that the shop has saved, with its check digit
  for (const [index, sscc] of body.parcels.entries()) {
    await labels[index].matchBarcodes([
      { type: 'code128', data: `(00)${sscc}` },
      { type: 'qrcode', data: `https://track.example.com/${sscc}` },
    ]);
  }
});

test('a customer cannot break the label', async () => {
  const name = 'R&D ^XZ ~JA_Lab';
  await ship({ ...ORDER, recipient: { ...ORDER.recipient, name } });

  const label = await printer.waitForLabel({ text: 'BK-10482' });
  assert.ok(label.texts.includes(name));
});

test('long addresses fit on the label', async () => {
  const recipient = {
    name: 'Internationale Forschungsgesellschaft für Meereskunde',
    street: 'Alexander-von-Humboldt-Straße 128, Building C, Goods entrance',
    city: '18055 Rostock',
    country: 'GERMANY',
  };
  await ship({ ...ORDER, recipient });

  const label = await printer.waitForLabel({ text: 'Rostock' });
  assert.deepEqual(await printer.check(label.zpl), []);
});

test('nothing is printed while the printer has no paper', async () => {
  await printer.setFaults({ paperOut: true });

  assert.deepEqual(await ship(ORDER), { status: 503, body: { error: 'The printer is not ready: no paper' } });
  assert.equal((await printer.status()).waiting, 0);
});

test('the shop answers when the printer is switched off', async () => {
  await printer.stop();
  try {
    const { status, body } = await ship(ORDER);
    assert.equal(status, 503);
    assert.match(body.error, /^Cannot reach the printer/);
  } finally {
    await printer.start();
  }
});
