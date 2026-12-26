const http = require('http');
const { createLabel, createSscc } = require('./label');
const { print, PrinterError } = require('./printer');

const SENDER = { name: 'Blue Kettle Coffee', street: 'Harbour Street 12', city: '20457 Hamburg' };
const COMPANY_PREFIX = '4012345';

async function readJson(request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  return JSON.parse(body);
}

/** POST /shipments with { order, recipient, weights } prints a label for each parcel. */
function createShop({ printer, firstSerial = 1 }) {
  let serial = firstSerial;

  async function ship({ order, recipient, weights }) {
    const parcels = weights.map((weight, index) => ({
      sscc: createSscc(COMPANY_PREFIX, serial + index),
      parcel: { number: index + 1, count: weights.length, weight: weight.toFixed(1) },
    }));
    const labels = parcels.map((parcel) => createLabel({ sender: SENDER, order, recipient, ...parcel }));
    serial += parcels.length; // before printing, so that no code is ever used twice
    await print(printer, labels);
    return { order, parcels: parcels.map(({ sscc }) => sscc) };
  }

  return http.createServer(async (request, response) => {
    const answer = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'POST' || request.url !== '/shipments') return answer(404, { error: 'Not found' });
    try {
      answer(201, await ship(await readJson(request)));
    } catch (err) {
      answer(err instanceof PrinterError ? 503 : 400, { error: err.message });
    }
  });
}

module.exports = { createShop };
