/** One virtual printer with its jobs, labels and recordings. All of it is only in the memory of its thread. */
import { VirtualPrinter, Timeline, defaults } from '../../../core/index.js';
import { realClock } from '../../../core/clock.js';
import { ToolError } from '../errors.mjs';
import { limitRender, toPaper } from '../printer.mjs';
import { activeFaults, toHolds } from './faults.mjs';
import { PrinterLog } from './log.mjs';
import { Recordings } from './recordings.mjs';

const HOST = '127.0.0.1'; // never another one
const MAX_WAITING = 1000; // labels
const MAX_CONNECTIONS = 20;

/** options: those of create_printer. clock: see core/clock.js */
export async function openSession({ id, options, limits, clock = realClock }) {
  const { paper, rollLabels = null, simulateSpeed, port } = options;
  const settings = {
    ...defaults,
    ...toPaper(paper),
    rollSize: rollLabels,
    labelsLeft: rollLabels,
    simulateSpeed,
    host: HOST,
    port: '0', // any that is free
    maxWaitingLabels: MAX_WAITING,
    maxPendingBytes: limits.expandedBytes,
  };
  const printer = new VirtualPrinter(settings, { clock, render: limitRender(limits) });
  const session = {
    id,
    limits,
    clock,
    printer,
    log: new PrinterLog(printer),
    timeline: new Timeline(printer),
    recordings: new Recordings(printer, clock),
    endpoint: null,
    get status() {
      const { heldBy, labelsLeft = null, full = false } = printer.status;
      return {
        cursor: this.log.cursor,
        lastJob: this.log.lastJob,
        waiting: this.log.countWaiting(),
        heldBy: toHolds(heldBy),
        faults: activeFaults(printer.configs),
        labelsLeft,
        full,
      };
    },
  };
  if (port) {
    const error = await printer.start();
    if (error) throw new ToolError('internal_error', `The port could not be opened: ${error}`);
    printer.server.maxConnections = MAX_CONNECTIONS;
    session.endpoint = { host: HOST, port: printer.server.address().port };
  }
  return session;
}
