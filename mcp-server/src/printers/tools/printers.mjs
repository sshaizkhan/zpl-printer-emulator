/** Creates, describes and deletes printers. */
import { z } from 'zod';
import { paper } from '../../arguments.mjs';
import { WRITES, codes, describeStatus, printerId, status, toText } from './arguments.mjs';

const endpoint = z.strictObject({ host: z.string(), port: z.int() }).nullable();
const describeEndpoint = ({ endpoint: open }) => (open ? [`It listens at ${open.host}:${open.port}.`] : []);

export const createPrinter = {
  name: 'create_printer',
  title: 'Create a virtual printer',
  description:
    'Creates a virtual Zebra printer that keeps its settings, stored formats and queue between jobs. To check a single label, validate_label needs no printer. It is removed after some time without a call. Delete it when you are done.',
  input: z.strictObject({
    paper,
    rollLabels: z.int().min(1).max(1000000).optional().describe('Labels on the roll. Without it, endless'),
    simulateSpeed: z.boolean().default(false).describe('Whether printing takes as long as on a real printer'),
    port: z.boolean().default(false).describe('Whether an application on this computer can print to it over TCP'),
  }),
  output: z.strictObject({ printerId: z.string(), endpoint, ...status }),
  annotations: WRITES,
  async run(args, { session }) {
    const { id, endpoint: open } = session;
    const result = { printerId: id, endpoint: open, ...session.status };
    return { result, text: toText([`Created ${id}. ${describeStatus(result)}.`, ...describeEndpoint(result)]) };
  },
};

export const getPrinterStatus = {
  name: 'get_printer_status',
  title: 'Look at a virtual printer',
  description: 'Tells what waits in a printer, what holds it, and the cursor of its last label.',
  input: z.strictObject({ printerId }),
  output: z.strictObject({
    endpoint,
    ...status,
    recording: z.enum(['off', 'metadata', 'replayable', 'ended']),
    files: z.int().describe('Stored formats, graphics and fonts'),
  }),
  codes,
  async run(args, { session }) {
    const { endpoint: open, printer, recordings } = session;
    const result = {
      endpoint: open,
      ...session.status,
      recording: recordings.state,
      files: printer.files.length,
    };
    const facts = `${describeStatus(result)}. ${result.files} stored files, recording ${result.recording}.`;
    return { result, text: toText([facts, ...describeEndpoint(result)]) };
  },
};

/** Its call never gets to a thread, see ../printers.mjs. */
export const deletePrinter = {
  name: 'delete_printer',
  title: 'Delete a virtual printer',
  description: 'Removes a printer with everything it has.',
  input: z.strictObject({ printerId }),
  output: z.strictObject({ deleted: z.literal(true) }),
  annotations: { readOnlyHint: false, destructiveHint: true },
  codes,
};
