const { commandName } = require('./trace');

const MAX_EVENTS = 1000;
const MAX_JOBS = 100000; // of clients. As many labels wait at most, unless the settings allow more
const MAX_DATA = 2000; // characters of one event
const BINARY = ['data', 'image', 'zpl'];

function describe({ type, ...event }, keepsData) {
  const details = Object.fromEntries(Object.entries(event).filter(([key]) => !BINARY.includes(key)));
  if (type === 'scenario') details.scenario = `${event.scenario.steps.length} steps`;
  if (type === 'zpl-settings') return { type };
  if (keepsData) {
    if (event.data) details.data = event.data.toString('utf8').slice(0, MAX_DATA);
    return { type, ...details };
  }
  if (type === 'command') {
    details.command = commandName(event.command);
    if (event.command.startsWith('!')) delete details.message;
  }
  return { type, ...details };
}

/**
 * The last things that happened to a printer: { seq, time, type, ... }, see trace.js. seq counts on when the
 * events are cleared, but from 1 after a restart, which another time in started tells. Received data and replies
 * are only kept while keepsData is true, and only their start. Each event of a job has the connection that sent it.
 */
class Timeline {
  constructor(printer) {
    this.events = []; // oldest first
    this.lastSeq = 0;
    this.started = new Date().toISOString();
    this.keepsData = false;
    this.connections = new Map(); // by job, also of those whose first event is gone
    printer.on('trace', (event) => {
      const time = new Date(printer.clock.now()).toISOString();
      if (event.type === 'job') this._remember(event);
      const connection = this.connections.get(event.job);
      this.events.push({
        seq: ++this.lastSeq,
        time,
        ...describe(event, this.keepsData),
        ...(connection && { connection }),
      });
      if (this.events.length > MAX_EVENTS * 2) this.events = this.events.slice(-MAX_EVENTS);
    });
  }

  _remember({ job, connection }) {
    if (connection === undefined) return; // not over TCP
    this.connections.set(job, connection);
    if (this.connections.size > MAX_JOBS) this.connections.delete(this.connections.keys().next().value);
  }

  /** The events after a number, at most MAX_EVENTS. */
  after(seq = 0) {
    return this.events.slice(-MAX_EVENTS).filter((event) => event.seq > seq);
  }

  clear() {
    this.events = [];
  }
}

module.exports = { MAX_EVENTS, Timeline };
