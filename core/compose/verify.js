/**
 * Checks the ZPL of a label. What was not checked is told too, because a check that did not run is no proof of anything.
 */

/** Keeps the time for the checks. inspect(zpl) resolves to what VirtualPrinter.inspect() tells, and labels, if it counts them. */
class Verifier {
  constructor(inspect, seconds) {
    this.inspect = inspect;
    this.end = performance.now() + seconds * 1000;
  }

  /** Whether there is still time to check another label */
  get hasTime() {
    return !!this.inspect && performance.now() < this.end;
  }

  /** Resolves to { findings, skipped, isPrinted }. skipped has each { check, reason, message } once. */
  async verify(zpl) {
    const { findings, skipped = [], labels = 1 } = await this.inspect(zpl);
    const reasons = new Map(
      skipped.map(({ check, reason, message }) => [`${check} ${reason}`, { check, reason, message }])
    );
    return {
      findings: findings.filter(({ severity }) => severity !== 'info'),
      skipped: [...reasons.values()],
      isPrinted: labels > 0,
    };
  }
}

module.exports = { Verifier };
