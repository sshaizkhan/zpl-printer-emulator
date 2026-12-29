/**
 * What has arrived and is not due yet, in the order of arrival, also between connections. getDelay() is read each
 * time, so that changing it also counts for what waits already. Items are objects, and get the time in arrived.
 */
class Schedule {
  constructor({ clock, getDelay, handle }) {
    Object.assign(this, { clock, getDelay, handle });
    this.items = [];
    this.isRunning = false;
    this.stopTimer = () => {};
  }

  add(item) {
    this.items.push({ ...item, arrived: this.clock.now() });
    this.run();
  }

  /** Handle what is due, one after the other, also if handling one of them calls this again. */
  run() {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      while (this.items.length && this._isDue()) this.handle(this.items.shift());
    } finally {
      this.isRunning = false;
    }
  }

  /** Handle everything, also what is not due. */
  flush() {
    const { getDelay } = this;
    this.getDelay = () => 0;
    this.run();
    this.getDelay = getDelay;
  }

  // Whether the first one is. Otherwise, run() is called when it is.
  _isDue() {
    this.stopTimer();
    // Not how much of the delay has passed: rounding could leave a rest that is too small to move the clock
    const due = this.items[0].arrived + this.getDelay();
    const now = this.clock.now();
    if (due > now) this.stopTimer = this.clock.after(due - now, () => this.run(), { keepAlive: false });
    return due <= now;
  }

  remove(isRemoved) {
    this.items = this.items.filter((item) => !isRemoved(item));
  }

  clear() {
    this.stopTimer();
    this.items = [];
  }
}

module.exports = { Schedule };
