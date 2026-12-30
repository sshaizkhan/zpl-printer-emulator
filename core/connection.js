/**
 * One client over TCP. It collects what the client sends, and passes it on when the client falls silent, because a
 * connection does not tell where a job ends. It knows nothing about ZPL or its prefixes.
 */
const { isTruthy } = require('./faults');

const IDLE_MS = 100; // silence that marks the end of a job
const BUSY_MS = 500; // a client that never falls silent for that long gets its complete labels anyway
const UNFINISHED_MS = 3000; // the same, for a label without its ^XZ or a part of a command

const MAYBE_BASE64 = /^[\w+/=\s-]*$/; // which only makes sense as a whole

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
    this.isEnded = false; // the client has finished sending, but can still read
    this.isClosed = false;
    this.received = Buffer.alloc(0); // since the last pass to intake
    this.maybeBase64 = true; // since the last silence
    this.stopTimer = () => {};

    intake.connections.add(this);
    events.trace('connected', { connection: number });
    events.emit('connected', this.client);
    sock.on('data', (data) => this._receive(data));
    sock.on('end', () => this._onEnd());
    sock.on('close', () => {
      this.isClosed = true;
      intake.release(this);
      events.trace('disconnected', { connection: number });
      events.emit('disconnected', this.client);
    });
    // A client that was finished may be gone when its reply comes
    sock.on('error', (err) => this.isEnded || console.error('Socket error:', err.message));
  }

  // The pieces are only joined when somebody needs them, because that takes time
  get received() {
    if (this.pieces.length > 1) this.pieces = [Buffer.concat(this.pieces)];
    return this.pieces[0];
  }

  set received(data) {
    this.pieces = [data];
    this.receivedBytes = data.length;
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
    if (!this.receivedBytes) this.waitsSince = this.clock.now();
    const arrived = data.subarray(0, left);
    const accepted = arrived.subarray(0, intake.room);
    this.pieces.push(accepted);
    this.receivedBytes += accepted.length;
    // A plain text field can look like Base64 on its own. Check each piece only until one rules it out.
    this.maybeBase64 &&= MAYBE_BASE64.test(accepted.toString('latin1'));
    events.emit('received', { client: this.client, bytes: intake.incompleteOf(this) });
    if (accepted.length < arrived.length) {
      this.refuse(data.length - accepted.length);
      this._pass({ isEnd: true });
    } else if (data.length >= left) this._drop();
    else {
      if (this._isOverdue()) this._pass();
      this.stopTimer = this.clock.after(IDLE_MS, () => this._onSilence());
    }
  }

  // Whether to handle what is complete, although the client goes on. Without keepTcpSocket, the silence also ends the
  // connection, so it cannot be left out.
  _isOverdue() {
    return this.isKept && !this.maybeBase64 && this.clock.now() - this.waitsSince >= BUSY_MS;
  }

  _onSilence() {
    this.maybeBase64 = true;
    this._pass();
    if (this.isOver || !this.intake.hasDataOf(this)) return;
    this.stopTimer = this.clock.after(UNFINISHED_MS - IDLE_MS, () => this._pass({ isEnd: true }));
  }

  _onEnd() {
    const { events, intake, number } = this;
    this.isEnded = true;
    if (this.isOver) return;
    this.stopTimer();
    if (intake.bytesOf(this)) {
      events.trace('ended', { connection: number });
      this._pass({ isEnd: true });
    }
    intake.release(this);
  }

  /** Pass on what has arrived, without waiting for a silence. */
  flush() {
    this.stopTimer();
    if (this.receivedBytes) this._pass();
  }

  /** All its data is handled. */
  finish() {
    if (this.isEnded) this.sock.end();
  }

  // isEnd: whether nothing completes it any more
  _pass({ isEnd = false } = {}) {
    const data = this.received;
    this.received = Buffer.alloc(0);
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
