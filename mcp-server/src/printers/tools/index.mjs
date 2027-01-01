/**
 * The tools for virtual printers, which the server only offers with ZPL_MCP_PRINTERS=true. They are written as those of
 * ../../tools/index.mjs. run() gets { session, signal }: the printer that the call is for, see ../session.mjs, and
 * whether the client has cancelled the call. codes are error codes that only this tool has.
 */
import { assertPrintJob, clearPrinterFault, setPrinterFault } from './faults.mjs';
import { listPrintJobs, sendZpl, waitForLabel } from './jobs.mjs';
import { createPrinter, deletePrinter, getPrinterStatus } from './printers.mjs';
import { listPrinterEvents, replayRecording, startRecording, stopRecording } from './recordings.mjs';

export const printerTools = [
  createPrinter,
  getPrinterStatus,
  sendZpl,
  listPrintJobs,
  waitForLabel,
  setPrinterFault,
  clearPrinterFault,
  assertPrintJob,
  listPrinterEvents,
  startRecording,
  stopRecording,
  replayRecording,
  deletePrinter,
];
