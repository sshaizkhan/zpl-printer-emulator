/**
 * Labels that are not printed yet, in the order of their arrival, and the copy that is being printed.
 *
 * A job is a label with all its copies: { copies, printed, bytes, ... }. Its copies are only counted. Each one waits
 * until begin() makes it the active copy, and is over with finish(). Only one copy is active at a time. It still
 * counts as waiting, because it is not out of the printer yet, but nothing can stop it or start it again: it is
 * finished after cancel() too, and what starts a copy then belongs to another one.
 */
class PrintQueue {
  constructor(jobs = []) {
    this.jobs = [];
    this.bytes = 0; // of all jobs, without what they recall
    this.active = null; // the job whose copy is being printed. It can be cancelled, and no longer in jobs.
    for (const job of jobs) this.add(job);
  }

  add(job) {
    this.jobs.push(job);
    this.bytes += job.bytes;
  }

  get first() {
    return this.jobs[0];
  }

  /** Copies that are not printed yet, with the active one unless it is cancelled. */
  get copies() {
    return this.jobs.reduce((sum, { copies, printed }) => sum + copies - printed, 0);
  }

  /** Whether a copy waits for its start. */
  get hasNext() {
    const isActive = this.active !== null && this.active === this.first;
    return this.copies > (isActive ? 1 : 0);
  }

  /** What is left of the job that has started, 0 if none has. */
  get copiesLeft() {
    const { first } = this;
    return first?.isStarted ? first.copies - first.printed : 0;
  }

  /** Make the next copy the active one. Returns its job. */
  begin() {
    if (this.active) throw new Error('Another copy is being printed');
    this.active = this.first;
    this.active.isStarted = true;
    return this.active;
  }

  /** The active copy is over, printed or not. Returns whether its job still counts, so whether it was not cancelled. */
  finish() {
    const job = this.active;
    this.active = null;
    job.printed++;
    if (job !== this.first) return false;
    if (job.printed === job.copies) {
      this.jobs.shift();
      this.bytes -= job.bytes;
    }
    return true;
  }

  /** Remove all jobs, and return them. */
  cancel() {
    this.bytes = 0;
    return this.jobs.splice(0);
  }
}

module.exports = { PrintQueue };
