// The amount if a limit is set, and more than that otherwise
const limitOf = (value) => (Number(value) > 0 ? Number(value) : Infinity);

/** How much a printer keeps, and what still fits: maxWaitingLabels and maxPendingBytes. */
class Capacity {
  /** countCopies and countBytes are functions: the labels that wait, and the bytes that are not printed yet. */
  constructor(configs, { countCopies, countBytes }) {
    Object.assign(this, { configs, countCopies, countBytes });
  }

  get maxBytes() {
    return limitOf(this.configs.maxPendingBytes);
  }

  get maxCopies() {
    return limitOf(this.configs.maxWaitingLabels);
  }

  get isFull() {
    return this.countCopies() >= this.maxCopies || this.countBytes() >= this.maxBytes;
  }

  fits(bytes) {
    return this.countBytes() + bytes <= this.maxBytes;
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

module.exports = { Capacity };
