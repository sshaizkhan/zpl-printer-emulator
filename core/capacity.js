// The amount if a limit is set, and more than that otherwise
const limitOf = (value) => (Number(value) > 0 ? Number(value) : Infinity);

const CONTROL_BYTES = 1024;

/** How much a printer keeps, and what still fits: maxWaitingLabels and maxPendingBytes. */
class Capacity {
  /**
   * These are functions. countCopies: the labels that wait. countBytes: what is not printed yet. countControlBytes: how
   * much of that is only commands such as ~HS. They have CONTROL_BYTES of their own, so they take no room from labels.
   */
  constructor(configs, { countCopies, countBytes, countControlBytes = () => 0 }) {
    Object.assign(this, { configs, countCopies, countBytes, countControlBytes });
  }

  get maxBytes() {
    return limitOf(this.configs.maxPendingBytes);
  }

  get maxCopies() {
    return limitOf(this.configs.maxWaitingLabels);
  }

  get labelBytes() {
    return this.countBytes() - Math.min(this.countControlBytes(), CONTROL_BYTES);
  }

  get isFull() {
    return this.countCopies() >= this.maxCopies || this.labelBytes >= this.maxBytes;
  }

  fits(bytes) {
    return this.labelBytes + bytes <= this.maxBytes;
  }

  fitsAsControl(bytes) {
    return this.countBytes() + bytes <= this.maxBytes + CONTROL_BYTES;
  }

  /** Why a label does not fit, or null. */
  findProblem(copies, bytes) {
    const { maxBytes, maxCopies } = this;
    const waiting = this.countCopies();
    if (waiting + copies > maxCopies) return `${waiting} of at most ${maxCopies} labels wait, and it has ${copies}`;
    if (!this.fits(bytes)) return `it keeps at most ${maxBytes} bytes, and the label has ${bytes}`;
    return null;
  }
}

module.exports = { CONTROL_BYTES, Capacity };
