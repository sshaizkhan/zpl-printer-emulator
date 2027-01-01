/** Sends ZPL to a printer, and tells what becomes of it. */
import { z } from 'zod';
import { fits, toAnswer } from '../../answer.mjs';
import { zpl } from '../../arguments.mjs';
import { checkUnpacked } from '../../printer.mjs';
import { barcode, describeBarcode } from '../../tools/scan-barcodes.mjs';
import { WRITES, after, codes, heldBy, job, printerId, state, toText, waitMs } from './arguments.mjs';
import { HOLDS } from '../faults.mjs';
import { readBarcodes } from '../labels.mjs';

const PRINT_MS = 5000; // how long send_zpl waits for its labels at most
const MAX_REPLY = 4000; // characters
const MAX_TEXTS = 50; // of a label
const MAX_LENGTH = 200; // characters of one

const JOB = {
  job: z.int(),
  state,
  copies: z.int().describe('Labels with all their copies, without refused ones'),
  printed: z.int(),
  waiting: z.int(),
  failed: z.int().describe('That cannot be drawn'),
  cancelled: z.int(),
  refused: z.int().describe('Because the printer is full'),
  waitedFor: heldBy.describe('All that has held it'),
  problems: z.array(z.string()),
};
const PUBLIC = Object.keys(JOB);
const pick = (found, keys) => Object.fromEntries(keys.map((key) => [key, found[key]]));

const describeJob = ({ job: number, state: now, copies, printed, waiting, waitedFor, problems }) =>
  [
    `Job ${number}: ${now}, ${printed} of ${copies} labels printed`,
    ...(waiting ? [`${waiting} waiting`] : []),
    ...(waitedFor.length ? [`held by ${waitedFor.join(', ')}`] : []),
  ].join(', ') + ['.', ...problems.map((problem) => `Problem: ${problem}`)].join('\n');

/** The answer of send_zpl for a job as PrinterLog describes it, with so many characters of its reply and problems. */
function toReceipt(found, { cursor, reply }, { characters, problems }) {
  const kept = reply && reply.slice(0, characters).replace(/[\uD800-\uDBFF]$/, ''); // no half of an emoji
  const told = { ...found, problems: found.problems.slice(0, problems) };
  const isCut = told.problems.length < found.problems.length;
  const lines = [
    describeJob(told),
    ...(isCut ? ['There are more problems, see list_print_jobs.'] : []),
    ...(reply ? [`Reply: ${JSON.stringify(kept)}`] : []),
  ];
  return {
    result: { ...pick(told, PUBLIC), cursor, reply: kept, replyCut: reply !== null && kept.length < reply.length },
    text: toText(lines),
  };
}

const MOST = 999999999; // of any number in a receipt
/** The largest receipt without a reply or problems. If it has no room, the job must not be accepted. */
const LARGEST = toReceipt(
  {
    ...Object.fromEntries(PUBLIC.map((key) => [key, MOST])),
    state: 'nothing_to_print',
    waitedFor: HOLDS,
    problems: [''],
  },
  { cursor: MOST, reply: ' ' },
  { characters: 0, problems: 0 }
);

/** The receipt with as much of the reply, and then of the problems, as the limit has room for. */
function fitReceipt(limits, found, facts) {
  const withParts = (characters, problems) => toReceipt(found, facts, { characters, problems });
  const hasRoom = (...parts) => fits(limits, withParts(...parts));
  let problems = found.problems.length;
  while (problems > 0 && !hasRoom(0, problems)) problems--;
  let [least, most] = [0, MAX_REPLY];
  while (least < most) {
    const middle = Math.ceil((least + most) / 2);
    if (hasRoom(middle, problems)) least = middle;
    else most = middle - 1;
  }
  return withParts(least, problems);
}

export const sendZpl = {
  name: 'send_zpl',
  title: 'Print on a virtual printer',
  description:
    'Sends one job to a printer, and returns its replies, such as to ~HS. "printed" means that all labels came out, "held" that a fault stops them, and "accepted" that they are on their way.',
  input: z.strictObject({ printerId, zpl }),
  output: z.strictObject({
    ...JOB,
    cursor: z.int().describe('Before this job, for wait_for_label'),
    reply: z.string().nullable(),
    replyCut: z.boolean().describe('Whether the reply was longer'),
  }),
  annotations: WRITES,
  codes,
  async run({ zpl: sent }, { session }) {
    const { clock, limits, log, printer } = session;
    checkUnpacked(limits, sent);
    toAnswer(limits, LARGEST); // afterwards, an error would hide that the job was accepted
    const { cursor } = log;
    const replies = [];
    const printed = printer.receive(sent, (reply) => replies.push(reply));
    const { lastJob } = log; // the printer has handled the commands already
    let stopTimer;
    const late = new Promise((resolve) => {
      stopTimer = clock.after(Math.min(PRINT_MS, limits.timeoutMs / 2), resolve);
    });
    try {
      await Promise.race([printed, late]);
    } finally {
      stopTimer();
    }
    const found = log.describe(lastJob);
    const reply = replies.length ? Buffer.concat(replies).toString() : null;
    return fitReceipt(limits, found, { cursor, reply });
  },
};

export const listPrintJobs = {
  name: 'list_print_jobs',
  title: 'List the jobs of a virtual printer',
  description:
    'Lists what a printer has received, oldest first, also over TCP: what was printed, what held it, and what became of the reply.',
  input: z.strictObject({
    printerId,
    afterJob: z.int().min(0).default(0),
    limit: z.int().min(1).max(100).default(20),
  }),
  output: z.strictObject({
    jobs: z.array(
      z.strictObject({
        ...JOB,
        source: z.enum(['send_zpl', 'tcp']),
        bytes: z.int(),
        replyBytes: z.int(),
        reply: z
          .enum(['returned', 'sending', 'sent', 'not_sent', 'suppressed', 'not_connected', 'ignored'])
          .nullable()
          .describe('null if nothing was asked'),
      })
    ),
    more: z.boolean().describe('Whether there are later ones'),
    expired: z.boolean().describe('Whether some after afterJob are not kept any more'),
  }),
  codes,
  async run({ afterJob, limit }, { session: { log } }) {
    const numbers = [...log.jobs.keys()].filter((number) => number > afterJob);
    const jobs = numbers.slice(0, limit).map((number) => log.describe(number));
    const result = { jobs, more: numbers.length > limit, expired: afterJob < log.forgottenJob };
    const lines = [
      `${jobs.length} jobs${result.more ? ', and there are later ones' : ''}.`,
      ...(result.expired ? ['Some earlier ones are not kept any more.'] : []),
      ...jobs.map((each) => `${each.source}, reply ${each.reply ?? 'none'}. ${describeJob(each)}`),
    ];
    return { result, text: toText(lines) };
  },
};

export const waitForLabel = {
  name: 'wait_for_label',
  title: 'Wait for a printed label',
  description:
    'Returns the first label that a printer has printed after a cursor, or waits for it. Its barcodes are read from the image. Pass the returned cursor to get the next one.',
  input: z.strictObject({
    printerId,
    after,
    job,
    waitMs: waitMs(5000),
    image: z.boolean().default(false).describe('Whether to return the picture too'),
  }),
  output: z.strictObject({
    status: z.enum(['printed', 'timeout', 'expired']),
    cursor: z.int(),
    waiting: z.int(),
    heldBy,
    label: z
      .strictObject({
        job: z.int(),
        copy: z.int(),
        width: z.int().describe('Dots'),
        height: z.int(),
        waitedMs: z.int(),
        texts: z.array(z.string()),
        barcodes: z.array(barcode),
        unread: z.array(barcode),
      })
      .nullable(),
  }),
  codes,
  async run({ after: cursor, job: number, waitMs: ms, image }, { session, signal }) {
    const { clock, log } = session;
    log.checkKnown({ after: cursor, job: number });
    const answer = (facts, text, png) => {
      const { waiting, heldBy: holds } = session.status;
      const state = `${waiting} waiting${holds.length ? `, held by ${holds.join(', ')}` : ''}`;
      return {
        result: { ...facts, waiting, heldBy: holds },
        text: toText([`${text[0]} ${state}.`, ...text.slice(1)]),
        png,
      };
    };
    const expired = () =>
      answer({ status: 'expired', cursor: log.forgottenLabel, label: null }, [
        `Labels after ${cursor} are not kept any more. The oldest one is after ${log.forgottenLabel}.`,
      ]);
    if (log.isForgotten(cursor)) return expired();
    const found = await log.waitFor(() => log.labelsAfter(cursor, number)[0], { clock, ms, signal });
    if (!found) {
      return answer({ status: 'timeout', cursor, label: null }, [`No label was printed within ${ms} ms.`]);
    }
    const { barcodes, unread } = await readBarcodes(found);
    const texts = found.fields.filter(({ type }) => type === 'text').slice(0, MAX_TEXTS);
    const label = {
      ...pick(found, ['job', 'copy', 'width', 'height', 'waitedMs']),
      texts: texts.map(({ data }) => data.slice(0, MAX_LENGTH)),
      barcodes: barcodes.map((each) => pick(each, ['type', 'data'])),
      unread: unread.map((each) => pick(each, ['type', 'data'])),
    };
    const lines = [
      `Label ${found.cursor} of job ${label.job}, copy ${label.copy}, was printed after ${label.waitedMs} ms.`,
      ...label.barcodes.map((each) => `Read: ${describeBarcode(each)}`),
      ...label.unread.map((each) => `Not read: ${describeBarcode(each)}`),
      ...(label.texts.length ? [`Texts: ${JSON.stringify(label.texts)}`] : []),
    ];
    return answer({ status: 'printed', cursor: found.cursor, label }, lines, image ? found.image : undefined);
  },
};
