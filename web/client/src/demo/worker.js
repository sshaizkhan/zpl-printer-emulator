// Runs the printers of the web server in the browser, for the online demo
import './globals';
import { renderPreview } from '../../../server/preview';
import { describeCommands, findRecordingProblem, listProblems, replay } from '../../../../core';
import { LABELS_PER_ROLL } from '../../../../core/roll';
import { Printers } from '../../../server/printers';
import store from './store';

const PAGE = 'page'; // the only one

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
    const printer = await printers.add();
    printer.refill(LABELS_PER_ROLL);
    await start(printer);
    return printer.settings;
  },
  removePrinter: (printerId) => printers.remove(printerId),
  configurePrinter: (printerId, changes) => printers.get(printerId).configure(changes),
  changeForExample: (printerId, changes) => printers.examples.change(PAGE, printers.get(printerId), changes),
  endExample: () => printers.examples.end(PAGE),
  startPrinter: (printerId) => printers.get(printerId).start(),
  stopPrinter: (printerId) => printers.get(printerId).stop(),
  clearLabels: (printerId) => printers.get(printerId).clearLabels(),
  removeLabel: ({ printerId, id }) => printers.get(printerId).removeLabel(id),
  refill: (printerId, labels) => printers.get(printerId).refill(labels),
  takeLabel: (printerId, labelId) => printers.get(printerId).takeLabel(labelId),
  startPrint: (printerId) => printers.get(printerId).startPrint(),
  getDiagnostics: (printerId, after) => printers.get(printerId).diagnostics(after),
  clearDiagnostics: (printerId) => printers.get(printerId).timeline.clear(),
  keepData: (printerId, data) => {
    printers.get(printerId).timeline.keepsData = data;
  },
  startRecording: (printerId, data) => printers.get(printerId).startRecording({ redacted: !data }),
  getRecording: (printerId) => printers.get(printerId).recording,
  removeRecording: (printerId) => printers.get(printerId).removeRecording(),
  replay: (recording) => {
    const problem = findRecordingProblem(recording);
    if (problem) throw new Error(problem);
    return replay(recording);
  },
  print: (printerId, zpl) => printers.get(printerId).print(zpl),
  check: async (printerId, zpl) => listProblems(await printers.get(printerId).inspect(zpl)),
  listCommands: () => describeCommands(),
  listFiles: (printerId) => printers.get(printerId).files,
  draw: (printerId, zpl, size) => printers.get(printerId).draw(zpl, size),
  place: (printerId, zpl, size) => printers.get(printerId).place(zpl, size),
  renderPreview: (zpl, { density, width, height, unit }) => renderPreview(zpl, { density, width, height, unit }),
};

addEventListener('message', async ({ data: { id, name, args } }) => {
  try {
    postMessage({ id, result: await api[name](...args) });
  } catch (err) {
    postMessage({ id, error: err.message });
  }
});
