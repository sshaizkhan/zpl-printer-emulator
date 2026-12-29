/**
 * One client over TCP. It collects what the client sends, and passes it on when the client falls silent, because a
 * connection does not tell where a job ends. It knows nothing about ZPL or its prefixes.
 */
const { isTruthy } = require('./faults');

const IDLE_MS = 100; // silence that marks the end of a job
const UNFINISHED_MS = 3000; // the same, for a label without its ^XZ or a part of a command

/**
 * intake: see intake.js. configs, clock and events: those of the printer.
 * For one that was open when a recording started: counted is how many bytes count for tcpDropAfter already, and isKept
 * whether it stays open after a job.
 */
class Connection {
  constructor(sock, number, { intake, configs, clock, events, counted = 0, isKept }) {
    Object.assign(this, { sock, number, intake, configs, clock, events, counted });
    this.client = `${sock.remoteAddress}:${sock.remotePort}`;
    this.isKept = isKept ?? isTruthy(configs.keepTcpSocket);
    this.isOver = false; // whether what still comes is lost
    this.isRefused = false; // whether that is so because the printer is full
    this.isClosed = false;
    this.buffer = Buffer.alloc(0); // since the last silence
    this.stopTimer = () => {};

    intake.connections.add(this);
    events.trace('connected', { connection: number });
    events.emit('connected', this.client);
    sock.on('data', (data) => this._receive(data));
    sock.on('close', () => {
      this.isClosed = true;
      intake.release(this);
      events.trace('disconnected', { connection: number });
      events.emit('disconnected', this.client);
    });
    sock.on('error', (err) => console.error('Socket error:', err.message));
  }

  get dropLimit() {
    return Number(this.configs.tcpDropAfter);
  }

  /** The settings have changed: bytes count from when tcpDropAfter is switched on. */
  update() {
    if (!(this.dropLimit > 0)) this.counted = 0;
  }

  _receive(data) {
    const { events, intake } = this;
    events.trace('received', { connection: this.number, bytes: data.length, data });
    if (this.isOver) return;
    this.stopTimer();
    const left = this.dropLimit > 0 ? Math.max(this.dropLimit - this.counted, 0) : Infinity;
    this.counted = this.dropLimit > 0 ? this.counted + data.length : 0;
    const arrived = data.subarray(0, left);
    const accepted = arrived.subarray(0, intake.room);
    this.buffer = Buffer.concat([this.buffer, accepted]);
    events.emit('received', { client: this.client, bytes: intake.incompleteOf(this) });
    if (accepted.length < arrived.length) {
      this.refuse(data.length - accepted.length);
      this._pass({ isEnd: true });
    } else if (data.length >= left) this._drop();
    else this.stopTimer = this.clock.after(IDLE_MS, () => this._onSilence());
  }

  _onSilence() {
    this._pass();
    if (this.isOver || !this.intake.hasDataOf(this)) return;
    this.stopTimer = this.clock.after(UNFINISHED_MS - IDLE_MS, () => this._pass({ isEnd: true }));
  }

  // isEnd: whether nothing completes it any more
  _pass({ isEnd = false } = {}) {
    const data = this.buffer;
    this.buffer = Buffer.alloc(0);
    this.intake.add({ connection: this, data, isEnd });
  }

  // What came before the cut has reached the printer, so its complete labels are printed
  _drop() {
    const { client, dropLimit } = this;
    this._reset('tcpDropAfter', dropLimit);
    this.events.emit('dropped', { client, bytes: dropLimit });
    this._pass({ isEnd: true });
  }

  /** Reset it because the printer is full. bytes: what is lost for sure. What waits is only read when it is its turn. */
  refuse(bytes) {
    if (this.isRefused) return;
    const { client, configs, events, intake } = this;
    this.isRefused = true;
    if (!this.isOver) this._reset('full', bytes, { waiting: intake.bytesOf(this) });
    const reason = `because the printer is full: it keeps at most ${configs.maxPendingBytes} bytes`;
    events.error(new Error(`The connection from ${client} was reset, ${reason}`));
  }

  _reset(reason, bytes, details) {
    this.stop();
    this.sock.resetAndDestroy();
    this.events.trace('dropped', { connection: this.number, bytes, reason, ...details });
  }

  /** What still comes is lost. */
  stop() {
    this.isOver = true;
    this.stopTimer();
  }
}

module.exports = { Connection };
