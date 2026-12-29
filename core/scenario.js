/**
 * Faults that are set and cleared at an exact point of a print job:
 *
 *   { "version": 1, "steps": [
 *     { "printed": 3, "set": { "zplHeadOpen": true } },
 *     { "after": 2000, "set": { "zplHeadOpen": false } }
 *   ] }
 *
 * The steps run once, one after the other. Each has one trigger, which counts from the step before it, or from
 * when the scenario was started: printed is a number of labels, and after a time in milliseconds.
 */
const { errors, status, warnings } = require('./flags.json');
const { LIMITS, withNewNames } = require('./settings');

const VERSION = 1;
const MAX_STEPS = 100;
const MAX_LABELS = 1000000;
const MAX_MS = 3600000;

const FLAGS = [...status, ...errors, ...warnings].map(({ key }) => key);
const TRIGGERS = { printed: [1, MAX_LABELS], after: [0, MAX_MS] };
const NUMBERS = { tcpDelay: [0, LIMITS.tcpDelay], tcpDropAfter: [0, LIMITS.tcpDropAfter] };

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isWithin = (value, [min, max]) => Number.isInteger(value) && value >= min && value <= max;

function describeProblem(step) {
  if (!isObject(step)) return 'it must be an object';
  const unknown = Object.keys(step).find((key) => key !== 'set' && !Object.hasOwn(TRIGGERS, key));
  if (unknown) return `there is no "${unknown}"`;
  const triggers = Object.keys(step).filter((key) => key !== 'set');
  if (triggers.length !== 1) return 'it needs one of "printed" and "after"';
  const [trigger] = triggers;
  const range = TRIGGERS[trigger];
  if (!isWithin(step[trigger], range)) return `"${trigger}" must be a whole number from ${range.join(' to ')}`;
  if (!isObject(step.set) || !Object.keys(step.set).length) return '"set" must have the faults to change';
  for (const [key, value] of Object.entries(withNewNames(step.set))) {
    if (Object.hasOwn(NUMBERS, key)) {
      if (!isWithin(value, NUMBERS[key])) return `"${key}" must be a whole number from ${NUMBERS[key].join(' to ')}`;
    } else if (FLAGS.includes(key) || key === 'tcpNoReply') {
      if (typeof value !== 'boolean') return `"${key}" must be true or false`;
    } else return `"${key}" is not a fault`;
  }
  return null;
}

/** Why a scenario cannot run, or null. */
function findProblem(scenario) {
  if (!isObject(scenario)) return 'A scenario must be an object';
  if (scenario.version !== VERSION) return `"version" must be ${VERSION}`;
  const { steps } = scenario;
  if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) {
    return `"steps" must be a list of 1 to ${MAX_STEPS} steps`;
  }
  const problems = steps.map(describeProblem);
  const first = problems.findIndex(Boolean);
  return first < 0 ? null : `Step ${first + 1}: ${problems[first]}`;
}

/**
 * Runs a scenario. change(settings) is called for each step.
 * A step for "printed" changes the settings before the next label starts.
 */
class Scenario {
  constructor({ steps }, { clock, change }) {
    this.steps = steps;
    this.clock = clock;
    this.change = change;
    this.start();
  }

  /** From the first step on. The faults stay as they are. */
  start() {
    this.cancel();
    this.state = 'running'; // done or cancelled
    this.doneAt = [];
    this._next();
  }

  cancel() {
    this.stopTimer?.();
    this.stopTimer = null;
    if (this.state === 'running') this.state = 'cancelled';
  }

  get summary() {
    const { state, steps, doneAt } = this;
    return {
      state,
      steps: steps.map((step, i) => ({
        ...step,
        doneAt: i < doneAt.length ? new Date(doneAt[i]).toISOString() : null,
      })),
    };
  }

  printed() {
    if (this.state !== 'running' || !this.labelsLeft) return;
    this.labelsLeft--;
    if (!this.labelsLeft) this._run();
  }

  _next() {
    const step = this.steps[this.doneAt.length];
    if (!step) {
      this.state = 'done';
      return;
    }
    this.labelsLeft = step.printed ?? 0;
    if (step.after !== undefined)
      this.stopTimer = this.clock.after(step.after, () => this._run(), { keepAlive: false });
  }

  _run() {
    const { set } = this.steps[this.doneAt.length];
    this.doneAt.push(this.clock.now());
    this._next();
    this.change(withNewNames(set));
  }
}

module.exports = { Scenario, findProblem };
