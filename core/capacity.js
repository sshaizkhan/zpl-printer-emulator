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

  // Commands are only looked for when it matters, because that takes time
  get isFull() {
    const { maxBytes } = this;
    return this.countCopies() >= this.maxCopies || (this.countBytes() >= maxBytes && this.labelBytes >= maxBytes);
  }

  /** Whether there is room for so many bytes of labels. Nothing always fits, also above a limit that was lowered. */
  fits(bytes) {
    return bytes <= 0 || this.countBytes() + bytes <= this.maxBytes || this.labelBytes + bytes <= this.maxBytes;
  }

  /** Why a label does not fit, or null: { limit, message }. limit is bytes or copies. */
  findProblem(copies, bytes) {
    const { maxBytes, maxCopies } = this;
    const waiting = this.countCopies();
    if (!this.fits(bytes)) {
      return { limit: 'bytes', message: `it keeps at most ${maxBytes} bytes, and the label has ${bytes}` };
    }
    if (waiting + copies > maxCopies) {
      return { limit: 'copies', message: `${waiting} of at most ${maxCopies} labels wait, and it has ${copies}` };
    }
    return null;
  }
}

/** What a client is told over HTTP. */
const describeRefused = (labels) =>
  `The printer is full, and has refused ${labels} ${labels === 1 ? 'label' : 'labels'}`;

module.exports = { CONTROL_BYTES, Capacity, describeRefused };
