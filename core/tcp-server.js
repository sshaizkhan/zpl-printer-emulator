/**
 * What a printer receives over TCP, until it is a job: listening, connections, and the simulated faults of both.
 * A connection does not tell where a job ends, so silence does.
 */
const net = require('net');
const { CONTROL_BYTES } = require('./capacity');
const { CONTROL_COMMANDS } = require('./commands');
const { isTruthy } = require('./faults');
const { isUnfinished, lastOf } = require('./formats');

const IDLE_MS = 100; // silence that marks the end of a job
const UNFINISHED_MS = 3000; // the same, for a label without its ^XZ or a part of a command
const HTTP_POST = /^POST [^\r\n]* HTTP\/[\d.]+\r\n(?:[^\r\n]+\r\n)*\r\n/;
// Commands that can go on: ~HQ is part of ~HQES, and a character follows ^CC. That one starts no command.
const PARTIAL_COMMAND = /(?<![\^~]C[CTD])[\^~](?:[A-Z]?|HQ[A-Z]?|C[CTD])$/i;
const PARTIAL_CONTROL = /^(?:~[A-Z]?|![^^~]*)$/i; // the start of one of CONTROL_COMMANDS

// How many bytes of the received data can be handled: what follows is a label or a command that has not arrived
// completely. A format that changes the prefixes is also handled before what follows it is looked at. As latin1, each
// byte is one character, also when the data ends within a character of UTF-8.
function completeLength(data, prefixes) {
  const text = data.toString('latin1');
  const isPost = text.startsWith('POST '); // the header belongs to the whole body
  const reader = prefixes.clone();
  const { zpl, toOriginal } = isPost ? reader.normalize(text) : reader.normalizeUntilChange(text);
  let end = zpl.length;
  if (isUnfinished(zpl)) end = lastOf(zpl, '^XA');
  else end = PARTIAL_COMMAND.exec(zpl)?.index ?? end;
  return isPost && end < zpl.length ? 0 : toOriginal(end);
}

// How many bytes are commands that a full printer still handles, up to the first other data
function controlLength(data, prefixes) {
  const text = data.subarray(0, CONTROL_BYTES).toString('latin1');
  const { zpl, toOriginal } = prefixes.clone().normalize(text);
  const [{ length }] = CONTROL_COMMANDS.exec(zpl);
  return length === zpl.length || PARTIAL_CONTROL.test(zpl.slice(length)) ? text.length : toOriginal(length);
}

const isControl = (data, prefixes) =>
  data.length > 0 && data.length <= CONTROL_BYTES && controlLength(data, prefixes) === data.length;

// Resolves to null once the server listens, or to the error
function listen(server, { host, port }) {
  return new Promise((resolve) => {
    const settle = (err) => {
      server.off('listening', onListening);
      server.off('error', settle);
      server.off('close', onClose);
      resolve(err);
    };
    const onListening = () => settle(null);
    const onClose = () => settle(new Error('Stopped before it was listening'));
    server.on('listening', onListening);
    server.on('error', settle);
    server.on('close', onClose);
    try {
      server.listen(parseInt(port, 10), host);
    } catch (err) {
      settle(err); // e.g. port out of range
    }
  });
}

function httpResponse(status, body) {
  const json = JSON.stringify(body);
  return `HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`;
}

/** Collects what one client sends, and cuts it into jobs. */
class Connection {
  constructor(sock, number, tcp) {
    Object.assign(this, { sock, number, tcp });
    this.server = tcp.server; // what still arrives after it is another one is lost
    this.client = `${sock.remoteAddress}:${sock.remotePort}`;
    this.isKept = isTruthy(tcp.configs.keepTcpSocket);
    this.buffer = Buffer.alloc(0); // what is no job yet
    this.isHeld = false; // whether that does not fit yet, see _hold()
    this.isLate = false; // whether it came too late to complete what was sent before it
    this.silentSince = null; // or the time when it has stopped to send
    this.isRefused = false;
    this.counted = 0; // bytes since tcpDropAfter was set
    this.stopTimer = () => {};

    tcp.sockets.add(sock);
    tcp.inputs.add(this);
    tcp.events.trace('connected', { connection: number });
    tcp.events.emit('connected', this.client);
    sock.on('data', (data) => this._receive(data));
    sock.on('close', () => this._closed());
    sock.on('error', (err) => console.error('Socket error:', err.message));
  }

  _receive(data) {
    const { clock, events } = this.tcp;
    events.trace('received', { connection: this.number, bytes: data.length, data });
    if (this.silentSince !== null) {
      const giveUpAt = this.silentSince + UNFINISHED_MS - IDLE_MS;
      this.isLate = clock.now() >= giveUpAt;
      this.silentSince = null;
      if (this.isLate && this.buffer.length) this._giveUp(giveUpAt);
    }
    const accepted = this.isHolding ? this._hold(data) : this._makeRoom(data);
    if (accepted && this._add(accepted)) this.stopTimer = clock.after(IDLE_MS, () => this._onSilence());
  }

  /** Whether some of its data does not fit yet. What comes after that is held too, to keep the order. */
  get isHolding() {
    return this.isHeld || this.tcp.jobs.some((job) => job.connection === this && job.isHeld);
  }

  _closed() {
    const { events, inputs, sockets } = this.tcp;
    sockets.delete(this.sock);
    if (!this.buffer.length) inputs.delete(this);
    events.trace('disconnected', { connection: this.number });
    events.emit('disconnected', this.client);
  }

  _onSilence() {
    this.silentSince = this.tcp.clock.now();
    this._takeComplete();
    this._waitForRest();
  }

  _waitForRest() {
    if (!this.buffer.length) return;
    const { clock } = this.tcp;
    const giveUpAt = this.silentSince + UNFINISHED_MS - IDLE_MS;
    this.stopTimer = clock.after(Math.max(giveUpAt - clock.now(), 0), () => this._giveUp(giveUpAt));
  }

  // The rest has not come in time. With a long delay, that can be known later than it was so.
  _giveUp(arrived) {
    this._takeJob(this.buffer.length, { arrived: Math.min(arrived, this.tcp.clock.now()) });
  }

  // Make jobs of what has arrived completely. While another job that waits can still change the prefixes, that is not
  // known, so everything becomes a job, whose rest comes back with putBack().
  _takeComplete(hasMore = false) {
    const { tcp } = this;
    let length;
    do {
      const isOpen = tcp.isUncertain(this);
      length = isOpen ? this.buffer.length : completeLength(this.buffer, tcp.prefixes);
      this._takeJob(length, { hasMore, isOpen });
    } while (length && this.buffer.length);
  }

  // Take the data out now: more may arrive while this job is rendering. hasMore: whether more follows, so that the
  // connection must stay open. isOpen: whether it can end in the middle of a label.
  _takeJob(length = this.buffer.length, { hasMore = false, isOpen = false, arrived } = {}) {
    const { tcp, sock, isHeld, isLate } = this;
    const data = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    if (!this.buffer.length) this.isHeld = false;
    if (sock.destroyed && !this.buffer.length) tcp.inputs.delete(this);
    if (tcp.server !== this.server || !length) return;
    this.isLate = false;
    const isKept = this.isKept || hasMore || this.buffer.length > 0;
    tcp.addJob(this, data, { isKept, isHeld, isLate, isOpen, arrived });
  }

  /**
   * The end of an open job turned out to be incomplete, so it belongs to what this connection has sent after it.
   * Returns false if nothing can complete it any more.
   */
  putBack(data) {
    const { inputs } = this.tcp;
    const next = this.tcp.jobs.find((job) => job.connection === this);
    if (next ? next.isLate : this.buffer.length > 0 && this.isLate) return false;
    if (next) {
      next.data = Buffer.concat([data, next.data]);
      next.isControl = false;
      return true;
    }
    this.buffer = Buffer.concat([data, this.buffer]);
    inputs.add(this); // it can be closed
    if (this.silentSince !== null) this._waitForRest();
    return true;
  }

  // Returns false if this was where the connection drops
  _add(data) {
    const { configs, events } = this.tcp;
    const limit = Number(configs.tcpDropAfter);
    const room = limit > 0 ? Math.max(limit - this.counted, 0) : Infinity;
    this.counted = limit > 0 ? this.counted + data.length : 0;
    this.buffer = Buffer.concat([this.buffer, data.subarray(0, room)]);
    events.emit('received', { client: this.client, bytes: this.buffer.length });
    this.stopTimer();
    if (data.length < room) return true;
    // What came before the cut has reached the printer, so its complete labels are printed
    this._reset('tcpDropAfter', limit);
    events.emit('dropped', { client: this.client, bytes: limit });
    this._takeJob();
    return false;
  }

  // Commands such as ~JA also come through when the printer is full, and first, because they can make room for the
  // rest. Returns what is left, or null if the connection was reset.
  _makeRoom(data) {
    const { capacity, prefixes } = this.tcp;
    if (capacity.fits(data.length)) return data;
    const received = Buffer.concat([this.buffer, data]);
    const length = controlLength(received, prefixes);
    if (length === received.length && capacity.fitsAsControl(data.length)) return data;
    if (length > 0 && length < received.length) {
      const missing = Math.max(length - this.buffer.length, 0);
      if (missing && !this._add(data.subarray(0, missing))) return null;
      this._takeJob(length, { hasMore: true, isOpen: this.tcp.isUncertain(this) });
      const rest = data.subarray(missing);
      if (capacity.fits(rest.length)) return rest;
      data = rest;
    }
    if (this.tcp.hasJobOf(this)) return this._hold(data);
    this.refuse();
    return null;
  }

  // A tcpDelay holds jobs of this connection, such as a ~JA that makes room. So it is only known after them whether
  // this fits. It becomes a job as usual, which keeps its place among those of the others, see TcpServer._handleJob().
  // All connections together can hold as much as the printer keeps, and commands in the room that these have besides.
  // Returns null if the connection was reset.
  _hold(data) {
    const { tcp } = this;
    if (!this.isHeld) this._takeComplete(true); // these fit
    if (!tcp.canHold(this, Buffer.concat([this.buffer, data]))) {
      this.refuse();
      return null;
    }
    this.isHeld = true;
    return data;
  }

  /** Reset it because the printer is full. What it holds is lost, but not the labels that have fitted. */
  refuse() {
    const { tcp } = this;
    this.stopTimer();
    this._reset('full', this.buffer.length);
    const reason = `because the printer is full: it keeps at most ${tcp.capacity.maxBytes} bytes`;
    tcp.events.error(new Error(`The connection from ${this.client} was reset, ${reason}`));
    if (!this.isHeld) this._takeComplete();
    this.isRefused = true;
    this.buffer = Buffer.alloc(0);
    this.isHeld = false;
    tcp.dropHeldOf(this);
    tcp.inputs.delete(this);
  }

  _reset(reason, bytes) {
    this.sock.resetAndDestroy();
    this.tcp.events.trace('dropped', { connection: this.number, bytes, reason });
  }
}

/**
 * - capacity   see capacity.js
 * - prefixes   those of the printer, see prefixes.js
 * - receive    async (text, job, reply): handles a job, whose number nextJob() gives
 * - events     see printer.js
 */
class TcpServer {
  constructor({ configs, clock, capacity, prefixes, nextJob, receive, events }) {
    Object.assign(this, { configs, clock, capacity, prefixes, nextJob, receive, events });
    this.server = null;
    this.sockets = new Set();
    this.inputs = new Set(); // connections, also closed ones as long as they have data that is no job yet
    this.jobs = []; // received and not handled yet, see addJob()
    this.stopTimer = null; // until the first of them is due, see tcpDelay
    this.connectionCount = 0; // since the start, for the numbers in trace events
  }

  get running() {
    return !!this.server?.listening;
  }

  get pendingBytes() {
    return this._countBytes(false);
  }

  _countBytes(isHeld) {
    const jobs = this.jobs.filter((job) => job.isHeld === isHeld).map(({ data }) => data.length);
    const inputs = [...this.inputs].filter((input) => input.isHeld === isHeld).map(({ buffer }) => buffer.length);
    return [...jobs, ...inputs].reduce((sum, bytes) => sum + bytes, 0);
  }

  /** How much of that is only commands that a full printer still handles. */
  get controlBytes() {
    const { prefixes } = this;
    const waiting = this.jobs.filter((job) => job.isControl && !job.isHeld).map(({ data }) => data.length);
    for (const { buffer, isHeld } of this.inputs) {
      if (!isHeld && isControl(buffer, prefixes)) waiting.push(buffer.length);
    }
    return waiting.reduce((sum, bytes) => sum + bytes, 0);
  }

  /** What connections hold besides, because it does not fit yet. */
  get heldBytes() {
    return this._countBytes(true);
  }

  /** Whether there is room for buffer, which is what this connection has not made a job of. */
  canHold(connection, buffer) {
    const { capacity, controlBytes, inputs, jobs, prefixes } = this;
    const others = [...inputs].filter((input) => input !== connection);
    const held = [...jobs, ...others].filter(({ isHeld }) => isHeld).map((from) => from.data ?? from.buffer);
    const all = [...held, buffer];
    const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
    const commands = sum(all.map((data) => controlLength(data, prefixes)));
    const room = Math.max(CONTROL_BYTES - controlBytes, 0); // all commands share it
    return sum(all.map(({ length }) => length)) - Math.min(commands, room) <= capacity.maxBytes;
  }

  /** Whether a job that waits can still change how the next data of this connection is read. */
  isUncertain(connection) {
    return this.jobs.some(
      (job) => (job.isOpen && job.connection === connection) || this.prefixes.isChangedBy(job.data.toString('latin1'))
    );
  }

  hasJobOf(connection) {
    return this.jobs.some((job) => job.connection === connection);
  }

  dropHeldOf(connection) {
    this.jobs = this.jobs.filter((job) => job.connection !== connection || !job.isHeld);
  }

  /** Resolves to null once listening, or to an error message if the port could not be opened. */
  async start() {
    if (this.server) return null;
    const server = this._create();
    this.server = server;
    const error = await listen(server, this.configs);
    if (!error) {
      this._started();
      return null;
    }
    if (this.server === server) {
      this.server = null;
      this.events.emit('server-error', error);
    }
    return error.message; // also if it was stopped meanwhile
  }

  /** See VirtualPrinter. */
  async move({ host, port }) {
    const { server } = this;
    const before = { host: this.configs.host, port: this.configs.port };
    const next = this._create();
    const isSamePort = Number(port) === Number(before.port);
    if (isSamePort) {
      server.close(); // its connections stay
      server.removeAllListeners('error');
    }
    const error = await listen(next, { host, port });
    if (this.server !== server) {
      next.close();
      return { error: 'The printer was stopped' };
    }
    if (!error) {
      this.stop();
      Object.assign(this.configs, { host, port });
      this.server = next;
      this._started();
      return { error: null };
    }
    let errorBefore = null;
    if (isSamePort) {
      errorBefore = await listen(server, before);
      if (errorBefore) this.stop();
      else this._watch(server);
    }
    this.events.emit('server-error', error);
    return { error: error.message, isOff: errorBefore?.message };
  }

  /** Also discards what was received and not handled yet. */
  stop() {
    if (!this.server) return;
    this.server.close();
    this.server = null;
    // A printer that is off must not keep printing
    for (const sock of this.sockets) sock.destroy();
    this.stopTimer?.();
    this.jobs = [];
    this.inputs.clear();
    this.events.trace('stopped');
    this.events.emit('stopped');
  }

  /** A client has connected. Returns the number of the connection. */
  accept(sock) {
    return new Connection(sock, ++this.connectionCount, this).number;
  }

  /**
   * - isKept   whether the connection stays open after it
   * - isHeld   whether it is only known when it is due if it fits
   * - isOpen   whether it is only known then where its last complete label ends
   * - isLate   whether it came too late to complete what was sent before it
   * - arrived  the time from which tcpDelay counts
   */
  addJob(connection, data, { isKept, isHeld, isLate, isOpen, arrived = this.clock.now() }) {
    const job = { connection, data, arrived, isHeld, isLate, isOpen };
    job.isControl = !isOpen && isControl(data, this.prefixes);
    job.handle = () => this._handleJob(job, isKept);
    const next = this.jobs.findIndex((other) => other.arrived > arrived);
    this.jobs.splice(next < 0 ? this.jobs.length : next, 0, job);
    this.handleJobs();
  }

  // Everything that came before this job is handled, so now it fits or not. As in _makeRoom() of a connection, the
  // commands at its start always do, and can make room for the rest. The prefixes are known now, too.
  _handleJob({ connection, data, isHeld, isOpen }, isKept) {
    const { capacity, prefixes } = this;
    let rest = data;
    let mustFit = isHeld;
    while (rest.length) {
      let { length } = rest;
      if (mustFit && !capacity.fits(length)) {
        length = controlLength(rest, prefixes);
        const isRefused = length === rest.length ? !capacity.fitsAsControl(length) : !length;
        if (isRefused) {
          connection.refuse();
          return;
        }
      } else mustFit = false;
      if (isOpen) {
        length = Math.min(length, completeLength(rest, prefixes));
        if (!length && connection.isRefused) return;
        if (!length && connection.putBack(rest)) return;
        length ||= rest.length;
      }
      const part = rest.subarray(0, length);
      rest = rest.subarray(length);
      this._handle(connection, part, isKept || rest.length > 0 || connection.isHolding);
    }
  }

  /**
   * Handle the jobs that are due, in the order of arrival, also between connections. The delay is read each time, so
   * that changing it also counts for what is already waiting.
   */
  handleJobs() {
    while (this.jobs.length) {
      this.stopTimer?.();
      // Not how much of the delay has passed: rounding could leave a rest that is too small to move the clock
      const due = this.jobs[0].arrived + Number(this.configs.tcpDelay);
      const now = this.clock.now();
      if (due > now) {
        this.stopTimer = this.clock.after(due - now, () => this.handleJobs(), { keepAlive: false });
        return;
      }
      this.jobs.shift().handle(); // its commands count at once
    }
  }

  _create() {
    const server = net.createServer((sock) => {
      if (this.server === server) this.accept(sock);
      else sock.destroy();
    });
    return server;
  }

  _watch(server) {
    server.on('error', (err) => {
      if (this.server === server) this.server = null;
      this.events.emit('server-error', err);
    });
  }

  _started() {
    this._watch(this.server);
    this.events.trace('started');
    this.events.emit('started');
  }

  async _handle({ sock, number: connection }, data, isKept) {
    let text = data.toString('utf8');
    const { configs, events } = this;
    const job = this.nextJob();
    events.trace('job', { job, connection, bytes: data.length });
    // The client can be gone by now
    const reply = (response, { end = false } = {}) => {
      const answer = Buffer.from(response);
      const details = { job, connection, bytes: answer.length };
      let result = 'sending';
      if (isTruthy(configs.tcpNoReply)) result = 'suppressed';
      else if (!sock.writable) result = 'not connected';
      events.trace('reply', { ...details, data: answer, result });
      if (result !== 'sending') return;
      const done = (err) => events.trace('reply-sent', { ...details, ...(err && { error: err.message }) });
      if (end) sock.end(answer, done);
      else sock.write(answer, done);
    };

    // Labels can also be sent as the body of an HTTP POST
    if (HTTP_POST.test(text)) {
      reply(httpResponse('200 OK', { success: true }), { end: true });
      text = text.replace(HTTP_POST, '');
    } else if (text.includes('Host:') && text.includes('Connection: keep-alive') && text.includes('HTTP')) {
      events.emit('rejected');
      const answer = { success: false, message: 'Ajax call could not be handled' };
      reply(httpResponse('500 Internal Server Error', answer), { end: true });
      return;
    }

    await this.receive(text, job, reply);
    if (!isKept) sock.end();
  }
}

module.exports = { TcpServer };
