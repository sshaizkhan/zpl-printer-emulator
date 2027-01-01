/**
 * What a printer has received and printed: which job each label and reply belongs to. It only knows what the trace and
 * the labels of the printer tell, so it is the same for jobs of send_zpl and for those that came over TCP.
 *
 * Each printed label has a cursor, from 1. So "after this cursor" means the same however many labels are printed at once.
 */
import { ToolError } from '../errors.mjs';
import { toHolds } from './faults.mjs';

const MAX_JOBS = 500;
const MAX_LABELS = 200;
const MAX_BYTES = 32 * 1024 * 1024; // of the images and ZPL of these labels
const MAX_PROBLEMS = 10; // of a job
const MAX_MESSAGE = 300; // characters
const REFUSED = /^A label is not printed, because the printer is full/; // see core/dispatcher.js

const waitingOf = ({ copies, printed, failed, cancelled }) => copies - printed - failed - cancelled;

export class PrinterLog {
  constructor(printer) {
    this.printer = printer;
    this.jobs = new Map(); // by number
    this.labels = []; // oldest first
    this.queued = new Map(); // { job, left } by the number of the label that the trace has: copies that are not over
    this.lastJob = 0;
    this.cursor = 0; // of the last printed label
    this.forgottenJob = 0; // the last one that is gone
    this.forgottenLabel = 0;
    this.forgottenRequest = -1; // the cursor of the last job that is gone and asked for a label, but printed none
    this.latest = null; // what the trace has told about the label that comes next
    this.waiters = new Set();
    printer.on('trace', (event) => this._follow(event));
    printer.on('label', (label) => this._addLabel(label));
  }

  _follow(event) {
    const job = this.jobs.get(event.job);
    const copy = this.queued.get(event.label);
    const finish = (count) => {
      job[count]++;
      if (--copy.left === 0) this.queued.delete(event.label);
    };
    const handlers = {
      job: () => this._addJob(event),
      queued: () => {
        job.copies += event.copies;
        this.queued.set(event.label, { job, left: event.copies });
      },
      printed: () => {
        this.latest = event;
        finish('printed');
      },
      error: () => {
        if (!job) return; // of a connection
        if (copy && !event.isPrinted) finish('failed');
        if (REFUSED.test(event.message)) job.refused++;
        if (job.problems.length < MAX_PROBLEMS) job.problems.push(event.message.slice(0, MAX_MESSAGE));
      },
      cancelled: () => this._cancel(event.active),
      status: () => {
        for (const waiting of this.queued.values()) {
          for (const hold of toHolds(event.heldBy)) waiting.job.waitedFor.add(hold);
        }
      },
      command: () => {
        if (event.answered === false && job) job.reply ??= 'ignored';
      },
      reply: () => {
        job.replyBytes += event.bytes;
        job.reply = event.result.replaceAll(' ', '_');
      },
      'reply-sent': () => {
        if (job) job.reply = event.error ? 'not_sent' : 'sent';
      },
    };
    if (Object.hasOwn(handlers, event.type)) handlers[event.type]();
  }

  _addJob({ job, connection, bytes }) {
    this.lastJob = job;
    this.jobs.set(job, {
      job,
      source: connection === undefined ? 'send_zpl' : 'tcp',
      bytes,
      cursor: this.cursor,
      copies: 0,
      printed: 0,
      failed: 0,
      cancelled: 0,
      refused: 0,
      waitedFor: new Set(),
      reply: null,
      replyBytes: 0,
      problems: [],
    });
    if (this.jobs.size <= MAX_JOBS) return;
    // The printer only has so many that wait, see maxWaitingLabels
    const [oldest] = [...this.jobs.values()].filter((each) => !waitingOf(each) && each.job !== job);
    if (!oldest) return;
    this.jobs.delete(oldest.job);
    this.forgottenJob = Math.max(this.forgottenJob, oldest.job);
    const hasAsked = oldest.copies + oldest.refused > 0;
    if (hasAsked && !oldest.printed) this.forgottenRequest = Math.max(this.forgottenRequest, oldest.cursor);
  }

  // ~JA. active: the copy that still comes out
  _cancel(active) {
    for (const [label, { job, left }] of this.queued) {
      const stays = active?.label === label ? 1 : 0;
      job.cancelled += left - stays;
      if (stays) this.queued.set(label, { job, left: stays });
      else this.queued.delete(label);
    }
  }

  _addLabel({ id, zpl, fields, image, width, height }) {
    if (this.latest?.id !== id) throw new Error('The trace has not told about this label');
    const { job, copy, waited } = this.latest;
    const bytes = image.length + Buffer.byteLength(zpl);
    this.labels.push({ cursor: ++this.cursor, job, copy, waitedMs: waited, width, height, image, fields, bytes });
    let kept = this.labels.reduce((sum, label) => sum + label.bytes, 0);
    while (this.labels.length > 1 && (this.labels.length > MAX_LABELS || kept > MAX_BYTES)) {
      const gone = this.labels.shift();
      kept -= gone.bytes;
      this.forgottenLabel = gone.cursor;
    }
    for (const check of this.waiters) check();
  }

  /** Throws if there cannot be such a cursor or job yet, because it is probably of another printer. */
  checkKnown({ after, job }) {
    if (after > this.cursor) {
      const message = `after: The last cursor of this printer is ${this.cursor}, so ${after} is of another one`;
      throw new ToolError('invalid_arguments', message);
    }
    if (job > this.lastJob) {
      throw new ToolError('invalid_arguments', `job: The last job of this printer is ${this.lastJob}, not ${job}`);
    }
  }

  /** Whether some labels after the cursor are not kept any more. */
  isForgotten(after) {
    return after < this.forgottenLabel;
  }

  labelsAfter(after, job) {
    return this.labels.filter((label) => label.cursor > after && (job === undefined || label.job === job));
  }

  /**
   * Jobs with a label that was not over yet at the cursor: how often somebody has asked for a label since. A label is
   * proof of its job, also if that is not kept any more. isCut: whether there can be others that left no label.
   */
  submissionsAfter(after, job) {
    const isMeant = (number) => job === undefined || number === job;
    const since = new Set(this.labelsAfter(after, job).map((label) => label.job));
    for (const each of this.jobs.values()) {
      const isSince = each.cursor >= after || waitingOf(each) > 0;
      if (isMeant(each.job) && each.copies + each.refused > 0 && isSince) since.add(each.job);
    }
    const isCut =
      job === undefined
        ? this.forgottenRequest >= after || (this.forgottenJob > 0 && this.isForgotten(after))
        : !this.jobs.has(job) && !since.has(job);
    return { count: since.size, isCut };
  }

  /** The copies that are not over, of one job or of all. */
  countWaiting(job) {
    const waiting = [...this.queued.values()].filter((each) => job === undefined || each.job.job === job);
    return waiting.reduce((sum, { left }) => sum + left, 0);
  }

  /** A job as the tools tell it. */
  describe(number) {
    const { cursor, waitedFor, ...job } = this.jobs.get(number);
    const waiting = waitingOf(job);
    return { ...job, state: this._stateOf(job, waiting), waiting, waitedFor: [...waitedFor] };
  }

  _stateOf({ copies, failed, cancelled, refused }, waiting) {
    if (waiting) return this.printer.heldBy.length ? 'held' : 'accepted';
    if (failed || refused) return 'failed';
    if (cancelled) return 'cancelled';
    return copies ? 'printed' : 'nothing_to_print';
  }

  /** Calls check() after each label until it returns something. Resolves to that, or to null after so many ms. */
  waitFor(check, { clock, ms, signal }) {
    const found = check();
    if (found || ms === 0) return Promise.resolve(found ?? null);
    return new Promise((resolve) => {
      const settle = (value) => {
        stopTimer();
        this.waiters.delete(look);
        signal?.removeEventListener('abort', cancel);
        resolve(value);
      };
      const look = () => {
        const value = check();
        if (value) settle(value);
      };
      const cancel = () => settle(null); // nobody gets the answer any more
      const stopTimer = clock.after(ms, () => settle(null));
      this.waiters.add(look);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }
}
