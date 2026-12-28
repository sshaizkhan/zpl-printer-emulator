// Runs the printers of the web server in the browser, for the online demo
import './globals';
import { renderPreview } from '../../../server/preview';
import { describeCommands } from '../../../../core';
import { Printers } from '../../../server/printers';
import store from './store';

let starting = false;

// postMessage() copies the data, like a socket. That matters because settings are sent as the live object.
const broadcast = (event, data) => {
  if (starting && event === 'notification') return; // it names a port, which the demo does not have
  postMessage({ event, data });
};

const printers = new Printers({ store, broadcast });

async function start(printer) {
  starting = true;
  try {
    await printer.start();
  } finally {
    starting = false;
  }
}

const started = start(printers.first);

// The functions of src/api.js
const api = {
  snapshot: async () => {
    await started;
    return printers.snapshot();
  },
  addPrinter: async () => {
    const printer = printers.add();
    await start(printer);
    return printer.settings;
  },
  removePrinter: (printerId) => printers.remove(printerId),
  configurePrinter: (printerId, changes) => printers.get(printerId).configure(changes),
  startPrinter: (printerId) => printers.get(printerId).start(),
  stopPrinter: (printerId) => printers.get(printerId).stop(),
  clearLabels: (printerId) => printers.get(printerId).clearLabels(),
  removeLabel: ({ printerId, id }) => printers.get(printerId).removeLabel(id),
  refill: (printerId, labels) => printers.get(printerId).refill(labels),
  takeLabel: (printerId, labelId) => printers.get(printerId).takeLabel(labelId),
  startPrint: (printerId) => printers.get(printerId).startPrint(),
  print: (printerId, zpl) => printers.get(printerId).print(zpl),
  check: (printerId, zpl) => printers.get(printerId).check(zpl),
  listCommands: () => describeCommands(),
  listFiles: (printerId) => printers.get(printerId).files,
  draw: (printerId, zpl, size) => printers.get(printerId).draw(zpl, size),
  renderPreview: (zpl, { density, width, height, unit }) => renderPreview(zpl, { density, width, height, unit }),
};

addEventListener('message', async ({ data: { id, name, args } }) => {
  try {
    postMessage({ id, result: await api[name](...args) });
  } catch (err) {
    postMessage({ id, error: err.message });
  }
});
