/**
 * The time of a printer. after(ms, run) returns a function that cancels it, and with keepAlive:
 * false, the program can end before. now() is in milliseconds since 1970,
 * and does not jump when somebody sets the clock of the computer.
 */
const realClock = {
  now: () => performance.timeOrigin + performance.now(),
  after(ms, run, { keepAlive = true } = {}) {
    const timer = setTimeout(run, ms);
    if (!keepAlive) timer.unref?.(); // a browser has numbers
    return () => clearTimeout(timer);
  },
};

/** What a clock on the wall shows at a time, in the time zone of this computer: the time whose UTC is that. */
const localTime = (now = Date.now()) => now - new Date(now).getTimezoneOffset() * 60_000;

/** A clock that only moves with advance(), for tests that must not depend on how fast the computer is. */
class ManualClock {
  constructor(now = 0) {
    this.time = now;
    this.timers = new Set();
  }

  now() {
    return this.time;
  }

  after(ms, run) {
    const timer = { at: this.time + Math.max(ms, 0), run };
    this.timers.add(timer);
    return () => this.timers.delete(timer);
  }

  /** settle is awaited before each timer and at the end: it resolves when nothing but the clock is waited for. */
  async advance(ms, settle = () => new Promise(setImmediate)) {
    const end = this.time + ms;
    for (;;) {
      await settle();
      const [next] = [...this.timers].sort((one, two) => one.at - two.at); // the same time: in order of creation
      if (!next || next.at > end) break;
      this.timers.delete(next);
      this.time = next.at;
      next.run();
    }
    this.time = end;
  }
}

module.exports = { ManualClock, localTime, realClock };
