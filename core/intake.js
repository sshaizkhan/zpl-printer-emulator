/**
 * The way of data from the connections to the printer: it waits in schedule.js, framing.js finds where it ends, and
 * admission.js decides whether it fits. This keeps what is on the way, and counts it.
 *
 * Data first waits for tcpDelay as it is. Only when it is its turn, everything that came before it is handled. So then,
 * and not earlier, it is known which prefixes count and how much room there is.
 */
const { decide } = require('./admission');
const { CONTROL_BYTES } = require('./capacity');
const { commandBytes } = require('./framing');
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
    this.rests = new Map(); // what of a connection was looked at, and is not complete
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

  /** Forget all data. */
  clear() {
    for (const connection of this.connections) connection.stop();
    this.connections.clear();
    this.rests.clear();
    this.schedule.clear();
    this.handling = null;
  }

  /** Forget a connection that has closed, once its data is handled. */
  release(connection) {
    const isHandled = this.handling?.connection === connection;
    if (connection.isClosed && !isHandled && !this.bytesOf(connection)) this.connections.delete(connection);
  }

  // In the order in which it was sent
  _partsOf(connection) {
    const waiting = this.schedule.items.filter((item) => item.connection === connection).map(({ data }) => data);
    return [this.rests.get(connection) ?? NOTHING, ...waiting, connection.buffer];
  }

  bytesOf(connection) {
    return sum(this._partsOf(connection).map(({ length }) => length));
  }

  /** How many of these are not known to be complete: without what tcpDelay holds. */
  incompleteOf(connection) {
    return (this.rests.get(connection) ?? NOTHING).length + connection.buffer.length;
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
    if (this.handling) return [...this.rests.values()];
    return [...this.connections].map((connection) => Buffer.concat(this._partsOf(connection)));
  }

  /** What takes room in the printer, see capacity.js. */
  get countedBytes() {
    return this.handling ? sum([...this.rests.values()].map(({ length }) => length)) : this.bytes;
  }

  /** How much of that is commands. */
  get countedCommandBytes() {
    return sum(this._counted.map((data) => commandBytes(data, this.prefixes)));
  }

  /**
   * How many bytes of data, which this connection has just received, can be kept. All connections together can hold as
   * much as the printer, even if it is full: what waits can be a ~JA that makes room.
   */
  roomFor(connection, data) {
    const { maxBytes } = this.capacity;
    const { bytes } = this;
    if (bytes + data.length <= maxBytes) return data.length;
    const all = [...this.connections].map((other) =>
      Buffer.concat([...this._partsOf(other), other === connection ? data : NOTHING])
    );
    const commands = sum(all.map((part) => commandBytes(part, this.prefixes)));
    return Math.max(maxBytes + Math.min(commands, CONTROL_BYTES) - bytes, 0);
  }

  _handleItem({ connection, data, isEnd }) {
    const { capacity, prefixes, rests } = this;
    const handling = { connection, data: Buffer.concat([rests.get(connection) ?? NOTHING, data]) };
    rests.delete(connection);
    this.handling = handling;
    try {
      // The printer can also be switched off meanwhile
      while (handling.data.length && this.handling === handling) {
        const { isRefused } = connection;
        const { verdict, length } = decide(handling.data, { prefixes, capacity, isEnd, isRefused });
        if (verdict === 'accept') this._accept(connection, length);
        else {
          if (verdict === 'wait') rests.set(connection, handling.data);
          if (verdict === 'refuse') this._refuse(connection);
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
    this.handle(connection, part, handling.data.length > 0 || this.bytesOf(connection) > 0);
  }

  // What it has sent after the data that does not fit is lost too
  _refuse(connection) {
    connection.refuse(this.handling.data.length + this.bytesOf(connection));
    connection.buffer = NOTHING;
    this.schedule.remove((item) => item.connection === connection);
  }
}

module.exports = { Intake };
