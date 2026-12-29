const { heldBy, isTruthy } = require('./faults');
const { LabelSensor } = require('./label-sensor');
const { PrintQueue } = require('./print-queue');

const isSet = (value) => value !== null && value !== undefined;

/** Where the next copy is, see PrintEngine. */
const STATES = Object.freeze({
  idle: 'idle', // there is none
  held: 'held', // a fault or the end of the roll stops it
  awaitingRemoval: 'awaiting removal', // the label before it must be taken first
  awaitingSignal: 'awaiting signal', // the applicator must start it
  ready: 'ready',
  printing: 'printing',
});

/**
 * Decides when each copy of a label is printed. It is the only one that changes the queue, the copy that is being
 * printed, the label sensor and the roll:
 *
 *   add() -> queued -> held, awaiting removal or awaiting signal -> ready -> printing -> completed, presented or failed
 *                  \________________________ cancel() -> cancelled
 *
 * - Only the next copy can be held or awaited, and state tells which. It follows from the settings and the sensor, so
 *   nothing has to be told twice: change them, and call run().
 * - Only a copy that is ready is started, and only one is printed at a time. Then nothing stops it any more, and what
 *   happens to the queue, such as cancel() or start(), is about the copies after it.
 * - A presented label is printed. It holds the next copy until take().
 *
 * After each of these steps, _changed() tells what the others need to know: what stops the printer, and that the
 * labels that wait must be saved.
 *
 * - copies    prints a copy, see copy-printer.js
 * - capacity  see capacity.js
 * - getMode   tells the print mode for labels that are not here yet. Each job has its own in media.mode
 * - onPrinted is called after each label, before the next one starts
 * - events    see printer.js
 * - active    the job whose copy an earlier printer had started, if there was one. It can be the first of the jobs
 */
class PrintEngine {
  constructor({ configs, copies, capacity, getMode, onPrinted, events, jobs = [], active = null }) {
    Object.assign(this, { configs, copies, capacity, getMode, onPrinted, events });
    this.queue = new PrintQueue(jobs, active);
    this.sensor = new LabelSensor(
      () => isTruthy(configs.labelSensor),
      () => this.queue.next?.media?.mode ?? getMode()
    );
    this.printing = null; // promise while labels are being printed
    this.needsSaving = false; // whether the labels that wait have changed since waiting-changed
    this.isSaved = jobs.length > 0; // whether there were any then
    this.lastStatus = JSON.stringify({ waiting: 0, heldBy: [] });
    this.isEnding = false; // see finish()
    this.removed = false;
  }

  get state() {
    const { queue, sensor } = this;
    if (queue.active) return STATES.printing;
    if (!queue.first) return STATES.idle;
    if (heldBy(this.configs).length) return STATES.held;
    if (sensor.presented) return STATES.awaitingRemoval;
    return sensor.heldBy(true).length ? STATES.awaitingSignal : STATES.ready;
  }

  /** What stops the printer, e.g. ['zplPaperOut']. */
  get heldBy() {
    return [...heldBy(this.configs), ...this.sensor.heldBy(this.queue.hasNext)];
  }

  /** full is only there if it is true, labelsLeft unless the roll is endless, and presented while a label can be taken. */
  get status() {
    const { labelsLeft } = this.configs;
    const { presented } = this.sensor;
    return {
      waiting: this.queue.copies,
      heldBy: this.heldBy,
      ...(this.capacity.isFull && { full: true }),
      ...(isSet(labelsLeft) && { labelsLeft: Number(labelsLeft) }),
      ...(presented && { presented }),
    };
  }

  /**
   * Add a job, see print-queue.js. Call run() after the last one. parts is a promise for what it consists of. Resolves
   * once its copies are printed, held or cancelled, or at once if that takes as long as on a real printer.
   */
  add(job, parts) {
    const settled = new Promise((settle) => (job.settle = settle));
    if (this.copies.isSlow) job.settle();
    job.ready = parts.then((ready) => {
      job.parts = ready;
      this._saveLater();
    });
    this.queue.add(job);
    return settled;
  }

  /** Print what can be printed. Call this after each change of the settings too. */
  run() {
    this.printing ??= this._printAll();
    this._reportStatus();
  }

  /** Go on where an earlier printer was. Nothing has changed, so there is nothing to tell. */
  resume() {
    this.printing ??= this._printAll();
  }

  /** Cancel every copy that has not started, and its start signal. */
  cancel() {
    const { active, copiesToStart } = this.queue;
    if (copiesToStart && !this.removed) {
      const isComing = active && !this.copies.isDecided;
      this.events.trace('cancelled', {
        copies: copiesToStart,
        ...(isComing && { active: { label: active.label, copy: active.printed + 1 } }),
      });
    }
    for (const { settle } of this.queue.cancel()) settle();
    this.sensor.endStart();
    this._saveLater();
  }

  /** The start signal of an applicator. Returns why it does not count, or null. */
  start() {
    const problem = this.sensor.start(this.queue.hasNext);
    if (problem) return problem;
    this.events.trace('start-print');
    this.run();
    return null;
  }

  /** Somebody takes the presented label. Returns why that is not possible, or null. */
  take(labelId) {
    const { presented } = this.sensor;
    const problem = this.sensor.take(labelId);
    if (problem) return problem;
    this.events.trace('label-taken', { id: presented });
    this.run();
    return null;
  }

  refill(labels, left) {
    Object.assign(this.configs, { rollSize: labels, labelsLeft: left });
    this.events.trace('roll', { labels, left });
    this.events.configChanged();
    this.run();
  }

  /** Start no other copy, see finish(). */
  end() {
    this.isEnding = true;
  }

  /**
   * Print the active copy, and start no other. Resolves once waiting-changed was told for the copies that are left,
   * so that another printer can go on with them.
   */
  async finish() {
    this.end();
    await Promise.allSettled(this.queue.jobs.map(({ ready }) => ready));
    this._saveLater(); // already now, in case the program is ended before the active copy is out
    await this.printing;
  }

  /** Nothing is printed or told any more. */
  remove() {
    this.removed = true;
    this.cancel();
  }

  // One after the other, so they keep their arrival order
  async _printAll() {
    await null; // let run() store the promise first
    if (this.queue.active) await this._printActive(); // an earlier printer had started it
    while (this.state === STATES.ready && !this.isEnding && !this.removed) await this._printNext();
    this.printing = null;
    for (const { settle } of this.queue.jobs) settle(); // held
    this._changed();
  }

  _printNext() {
    this.queue.begin();
    this.sensor.endStart(); // it was for this copy
    return this._printActive();
  }

  async _printActive() {
    const job = this.queue.active;
    const labelId = await this.copies.print(job);
    if (this.removed) return;
    const isCancelled = !this.queue.finish();
    if (labelId) this._completed(labelId, job.media?.mode ?? this.getMode());
    this.needsSaving = true;
    if (isCancelled) return;
    if (job.printed === job.copies) job.settle();
    else if (job.pauseEvery && job.printed % job.pauseEvery === 0) this._pause();
    this._saveWaiting();
    // So that ~JA, others and a stop have their turn
    if (!this.copies.isSlow && this.state === STATES.ready) await new Promise(setImmediate);
  }

  // A label came out of the printer. One that could not be rendered needs no paper.
  _completed(labelId, mode) {
    const { configs } = this;
    this.sensor.printed(labelId, mode);
    if (isSet(configs.labelsLeft)) {
      configs.labelsLeft = Math.max(configs.labelsLeft - 1, 0);
      this.events.configChanged();
    }
    this.onPrinted();
    this._reportStatus();
  }

  _pause() {
    this.configs.zplPrinterPaused = true;
    this.events.configChanged();
  }

  _changed() {
    this._saveWaiting();
    this._reportStatus();
  }

  _saveLater() {
    this.needsSaving = true;
    this._saveWaiting();
  }

  // Labels that are printed right away are not worth saving
  _saveWaiting() {
    const hasLabels = this.queue.jobs.length > 0;
    const isWaiting = hasLabels && (this.copies.isSlow || this.isEnding || this.heldBy.length > 0);
    if (this.removed || !this.needsSaving || !(isWaiting || this.isSaved)) return;
    this.needsSaving = false;
    this.isSaved = hasLabels;
    this.events.emit('waiting-changed', hasLabels);
  }

  // Labels on their way to print are not reported, only those that are held
  _reportStatus() {
    if (this.removed) return;
    const { status } = this;
    if (!status.heldBy.length) status.waiting = 0;
    if (this.lastStatus === JSON.stringify(status)) return;
    this.lastStatus = JSON.stringify(status);
    this.events.trace('status', status);
    this.events.emit('status', status);
  }
}

module.exports = { PrintEngine, STATES };
