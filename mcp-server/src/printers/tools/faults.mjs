/** Sets faults as an operator would meet them, and checks what was printed meanwhile. */
import { z } from 'zod';
import { RESULTS, barcode, compare, describeBarcode, expected, judge } from '../../tools/scan-barcodes.mjs';
import { FAULT_NAMES, settingsOf } from '../faults.mjs';
import { readBarcodes } from '../labels.mjs';
import { WRITES, after, codes, describeStatus, heldBy, job, printerId, status, toText, waitMs } from './arguments.mjs';

const MAX_COUNT = 20; // labels that assert_print_job reads
const fault = z.enum(FAULT_NAMES);

function changeFault(session, name, isOn) {
  const { printer } = session;
  Object.assign(printer.configs, settingsOf(name, isOn));
  printer.update();
}

export const setPrinterFault = {
  name: 'set_printer_fault',
  title: 'Set a fault',
  description:
    'Gives a printer a fault. All but no_reply hold its labels until it is cleared. Others that are set stay. Use the returned cursor for assert_print_job.',
  input: z.strictObject({ printerId, fault }),
  output: z.strictObject(status),
  annotations: { ...WRITES, idempotentHint: true },
  codes,
  async run({ fault: name }, { session }) {
    changeFault(session, name, true);
    return { result: session.status, text: `Set ${name}. ${describeStatus(session.status)}.` };
  },
};

export const clearPrinterFault = {
  name: 'clear_printer_fault',
  title: 'Clear a fault',
  description:
    'Clears one fault of a printer, and no other. paper_out also loads a new roll if the old one is empty. Held labels print once nothing holds them.',
  input: z.strictObject({ printerId, fault }),
  output: z.strictObject(status),
  annotations: { ...WRITES, idempotentHint: true },
  codes,
  async run({ fault: name }, { session }) {
    const { printer } = session;
    const { cursor } = session.log; // labels can come out from now on
    changeFault(session, name, false);
    if (name === 'paper_out' && printer.configs.labelsLeft === 0) printer.refill();
    const result = { ...session.status, cursor };
    return { result, text: `Cleared ${name}. ${describeStatus(result)}.` };
  },
};

const REASONS = ['too_few', 'too_many', 'wrong_data', 'still_waiting', 'unsupported_barcode', 'expired'];

function findReasons({ count, emitted, waiting, results, isExpired }) {
  const verdicts = results.map(judge);
  const found = {
    too_few: emitted < count,
    too_many: emitted > count,
    wrong_data: verdicts.includes('failed'),
    still_waiting: count > 0 && waiting > 0, // it can still become one too many
    unsupported_barcode: verdicts.includes('incomplete'),
    expired: isExpired,
  };
  return REASONS.filter((reason) => found[reason]);
}

function judgeAll(reasons) {
  if (!reasons.length) return 'passed';
  const isExpired = reasons.includes('expired'); // then there were more than are kept
  const isCertain = (reason) =>
    reason !== 'unsupported_barcode' && reason !== 'expired' && !(reason === 'too_few' && isExpired);
  return reasons.some(isCertain) ? 'failed' : 'unknown';
}

export const assertPrintJob = {
  name: 'assert_print_job',
  title: 'Check what was printed',
  description:
    'Waits for the whole time, and then checks that exactly so many labels came out after a cursor, each with the expected barcodes in its image. So it finds duplicates, which wait_for_label does not. Labels before the cursor and of other printers do not count.',
  input: z.strictObject({
    printerId,
    after,
    job,
    count: z.int().min(0).max(MAX_COUNT).default(1).describe('0 to check that nothing came out'),
    expected: expected.describe('The barcodes of each label'),
    waitMs: waitMs(2000).describe('How long to watch for more labels'),
  }),
  output: z.strictObject({
    verdict: z.enum(['passed', 'failed', 'unknown']),
    reasons: z.array(z.enum(REASONS)),
    submitted: z.int().describe('Jobs that asked for a label'),
    submittedCut: z.boolean().describe('Whether there can be more, which are not kept'),
    emitted: z.int().describe('Labels that came out'),
    waiting: z.int(),
    heldBy,
    cursor: z.int(),
    labels: z.array(
      z.strictObject({
        cursor: z.int(),
        job: z.int(),
        copy: z.int(),
        barcodes: z.array(barcode),
        expected: z.array(barcode.partial({ type: true }).extend({ result: z.enum(RESULTS) })),
      })
    ),
  }),
  codes,
  async run({ after: cursor, job: number, count, expected: wanted = [], waitMs: ms }, { session, signal }) {
    const { clock, log } = session;
    log.checkKnown({ after: cursor, job: number });
    await log.waitFor(() => null, { clock, ms, signal });
    // All of this is from the same moment. What is printed while the barcodes are read does not count
    const emitted = log.labelsAfter(cursor, number);
    const { count: submitted, isCut: submittedCut } = log.submissionsAfter(cursor, number);
    const facts = {
      submitted,
      submittedCut,
      emitted: emitted.length,
      waiting: log.countWaiting(number),
      heldBy: session.status.heldBy,
      cursor: log.cursor,
    };
    const isExpired = log.isForgotten(cursor);
    const labels = [];
    for (const label of emitted.slice(0, MAX_COUNT)) {
      const { barcodes, unread } = await readBarcodes(label);
      labels.push({
        cursor: label.cursor,
        job: label.job,
        copy: label.copy,
        barcodes: barcodes.map(({ type, data }) => ({ type, data })),
        expected: compare(wanted, { barcodes, unread }),
      });
    }
    const results = labels.map((label) => label.expected);
    const reasons = findReasons({ ...facts, count, results, isExpired });
    const result = { verdict: judgeAll(reasons), reasons, ...facts, labels };
    const lines = [
      `${result.verdict}${reasons.length ? ` (${reasons.join(', ')})` : ''}: ${facts.emitted} of ${count} labels came out within ${ms} ms, from ${submittedCut ? 'at least ' : ''}${submitted} jobs. ${facts.waiting} waiting${facts.heldBy.length ? `, held by ${facts.heldBy.join(', ')}` : ''}.`,
      ...labels.map((label) => {
        const read = label.expected.length ? label.expected : label.barcodes;
        const codesRead = read.map((each) => `${each.result ?? 'read'} ${describeBarcode(each)}`);
        return `Label ${label.cursor}, job ${label.job}: ${codesRead.join(', ') || 'no barcode'}`;
      }),
    ];
    return { result, text: toText(lines) };
  },
};
