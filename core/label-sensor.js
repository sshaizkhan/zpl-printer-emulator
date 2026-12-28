const PEEL_MODES = ['peel off', 'linerless peel'];
const WAITS = { taken: 'labelNotTaken', start: 'noStartSignal' };

/**
 * What stops the next label in the print modes for peeling off and for an applicator, once labelSensor is on:
 * - Peel off: a printed label is presented, and the next one waits until it is taken.
 * - Applicator: each label waits for a start signal, which only counts while a label waits for it.
 *
 * Each label has the mode that was set when it was accepted. getMode tells that of the next one.
 */
class LabelSensor {
  constructor(isOn, getMode) {
    this.isOn = isOn;
    this.getMode = getMode;
    this.lastLabel = null; // the ID of the label that nobody has taken yet
    this.started = false; // the signal for the next label has come
  }

  /** The ID of the label that can be taken, or null. */
  get presented() {
    return this._isPeeling(this.getMode()) ? this.lastLabel : null;
  }

  _isPeeling(mode) {
    return this.isOn() && PEEL_MODES.includes(mode);
  }

  /** What stops the printer: [], or a list with one name. Without a label, an applicator has nothing to start. */
  heldBy(isWaiting) {
    if (this.presented) return [WAITS.taken];
    return isWaiting && this.isOn() && this.getMode() === 'applicator' && !this.started ? [WAITS.start] : [];
  }

  /** Each signal is for one label. */
  endStart() {
    this.started = false;
  }

  /** mode: that of the printed label, which can differ from the next one. */
  printed(labelId, mode) {
    this.lastLabel = this._isPeeling(mode) ? labelId : null;
  }

  /** Returns why the signal does not count, or null. */
  take(labelId) {
    const { presented } = this;
    if (!presented) return 'No label is presented';
    if (labelId !== undefined && labelId !== presented) return `Another label is presented: ${presented}`;
    this.lastLabel = null;
    return null;
  }

  start(isWaiting) {
    if (!this.heldBy(isWaiting).includes(WAITS.start)) return 'No label waits for a start signal';
    this.started = true;
    return null;
  }
}

module.exports = { LabelSensor };
