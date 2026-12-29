/**
 * The way of data from the connections to the printer: it waits in schedule.js, framing.js finds where it ends, and
 * admission.js decides whether it fits. This keeps what is on the way, and counts it.
 *
 * Data first waits for tcpDelay as it is. Only when it is its turn, everything that came before it is handled. So then,
 * and not earlier, it is known which prefixes count and how much room there is.
 */
const { decide } = require('./admission');
const { CONTROL_BYTES } = require('./capacity');
const { Reading, commandBytes } = require('./framing');
const { Schedule } = require('./schedule');

const NOTHING = Buffer.alloc(0);
const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);

/**
 * capacity and prefixes: those of the printer. handle(connection, data, isKept): handles a job, whose commands count at
 * once. isKept: whether the connection stays open after it.
 */
class Intake {
  constructor({ configs, clock, capacity, prefixes, handle }) {
    Object.assign(this, { capacity, prefixes, handle });
    this.connections = new Set(); // also closed ones, as long as they have data
    this.rests = new Map(); // { data, isCounted } of a connection: what was looked at, and is not complete
    this.handling = null; // the item whose turn it is, with the data that is left of it
    this.schedule = new Schedule({
      clock,
      getDelay: () => Number(configs.tcpDelay),
      handle: (item) => this._handleItem(item),
    });
  }

  /** isEnd: whether nothing completes the data any more. */
  add({ connection, data, isEnd }) {
    this.schedule.add({ connection, data, isEnd });
  }

  /** The settings have changed. */
  update() {
    for (const connection of this.connections) connection.update();
    this.schedule.run();
  }

  /** Handle everything that waits now. */
  flush() {
    for (const connection of this.connections) connection.flush();
    this.schedule.flush();
  }

  /** Forget all data. */
  clear() {
    for (const connection of this.connections) connection.stop();
    this.connections.clear();
    this.rests.clear();
    this.schedule.clear();
    this.handling = null;
  }

  /** Call this when a connection has closed or ended. Once its data is handled, nothing needs it any more. */
  release(connection) {
    if (this.handling?.connection === connection || this.bytesOf(connection)) return;
    if (connection.isClosed) this.connections.delete(connection);
    else connection.finish();
  }

  _restOf(connection) {
    return this.rests.get(connection)?.data ?? NOTHING;
  }

  // In the order in which it was sent
  _partsOf(connection) {
    const waiting = this.schedule.items.filter((item) => item.connection === connection).map(({ data }) => data);
    return [this._restOf(connection), ...waiting, connection.received];
  }

  bytesOf(connection) {
    const waiting = this.schedule.items.filter((item) => item.connection === connection);
    return this.incompleteOf(connection) + sum(waiting.map(({ data }) => data.length));
  }

  /** How many of these are not known to be complete: without what tcpDelay holds. */
  incompleteOf(connection) {
    return this._restOf(connection).length + connection.receivedBytes;
  }

  /** Whether some of its data is not handled yet, without what comes after the last silence. */
  hasDataOf(connection) {
    return this.rests.has(connection) || this.schedule.items.some((item) => item.connection === connection);
  }

  get bytes() {
    return sum([...this.connections].map((connection) => this.bytesOf(connection)));
  }

  // While something is handled, only what came before it, so that it does not matter what has arrived meanwhile
  get _counted() {
    const isCounted = (connection) => this.rests.get(connection)?.isCounted ?? true;
    if (this.handling) return [...this.rests.keys()].filter(isCounted).map((connection) => this._restOf(connection));
    return [...this.connections].map((connection) =>
      Buffer.concat(this._partsOf(connection).slice(isCounted(connection) ? 0 : 1))
    );
  }

  /** What takes room in the printer, see capacity.js. */
  get countedBytes() {
    const rests = [...this.rests.values()];
    const bytesOf = (counted) =>
      sum(rests.filter(({ isCounted }) => isCounted === counted).map(({ data }) => data.length));
    return this.handling ? bytesOf(true) : this.bytes - bytesOf(false);
  }

  /** How much of that is commands. */
  get countedCommandBytes() {
    return sum(this._counted.map((data) => commandBytes(data, this.prefixes)));
  }

  /**
   * How many bytes more can be on the way, for all connections together: as much as the printer keeps, even if it is
   * full, because what waits can be a ~JA that makes room. The room of commands comes on top. Which bytes are commands
   * is not known yet, so labels can use it too until it is their turn.
   */
  get room() {
    return Math.max(this.capacity.maxBytes + CONTROL_BYTES - this.bytes, 0);
  }

  _handleItem({ connection, data, isEnd }) {
    const { capacity, prefixes, rests } = this;
    const before = this._restOf(connection);
    const all = before.length ? Buffer.concat([before, data]) : data;
    const handling = { connection, data: all, reading: null, accepted: 0 };
    rests.delete(connection);
    this.handling = handling;
    try {
      // The printer can also be switched off meanwhile
      while (handling.data.length && this.handling === handling) {
        // What was read counts until nothing of it is left: only its last part can change the prefixes
        if (!handling.reading?.first) handling.reading = new Reading(handling.data, prefixes);
        const { isRefused } = connection;
        const { verdict, length, isCounted } = decide(handling.reading, { capacity, isEnd, isRefused });
        if (verdict === 'accept') this._accept(connection, length);
        else {
          if (verdict === 'wait') rests.set(connection, { data: handling.data, isCounted });
          if (verdict === 'refuse') this.refuse();
          break;
        }
      }
    } finally {
      this.handling = null;
    }
    this.release(connection);
  }

  _accept(connection, length) {
    const { handling } = this;
    const part = handling.data.subarray(0, length);
    handling.data = handling.data.subarray(length);
    handling.reading.take(length);
    handling.accepted = length;
    this.handle(connection, part, handling.data.length > 0 || this.bytesOf(connection) > 0);
    handling.accepted = 0;
  }

  /**
   * What is handled does not fit. handle() calls this too, when a label turns out to be larger than what was sent. What
   * the connection has sent after it is lost too.
   */
  refuse() {
    const { handling } = this;
    if (!handling) return; // switched off meanwhile
    const { connection, data, accepted } = handling;
    const bytes = accepted + data.length + this.bytesOf(connection);
    handling.data = NOTHING;
    connection.received = NOTHING;
    this.schedule.remove((item) => item.connection === connection);
    connection.refuse(bytes);
  }
}

module.exports = { Intake };
