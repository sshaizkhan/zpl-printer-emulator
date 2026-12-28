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
// Commands that can go on: ~HQ is part of ~HQES, and a character follows ^CC
const PARTIAL_COMMAND = /[\^~](?:[A-Z]?|HQ[A-Z]?|C[CTD])$/i;
const PARTIAL_CONTROL = /^(?:~[A-Z]?|![^^~]*)$/i; // the start of one of CONTROL_COMMANDS

// How many bytes of the received data can be handled: what follows is a label or a command that has not arrived
// completely. As latin1, each byte is one character, also when the data ends within a character of UTF-8.
function completeLength(data, prefixes) {
  const text = data.toString('latin1');
  const { zpl, toOriginal } = prefixes.clone().normalize(text);
  let end = zpl.length;
  if (isUnfinished(zpl)) end = lastOf(zpl, '^XA');
  else end = PARTIAL_COMMAND.exec(zpl)?.index ?? end;
  if (end < zpl.length && text.startsWith('POST ')) return 0; // the header belongs to the whole body
  return toOriginal(end);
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
    this.held = Buffer.alloc(0); // what does not fit yet, see _hold()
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
    const { events } = this.tcp;
    events.trace('received', { connection: this.number, bytes: data.length, data });
    if (this.held.length) this._hold(data);
    else this._accept(data);
  }

  _accept(data) {
    const { clock } = this.tcp;
    const accepted = this._makeRoom(data);
    if (accepted && this._add(accepted)) this.stopTimer = clock.after(IDLE_MS, () => this._onSilence());
  }

  _closed() {
    const { events, inputs, sockets } = this.tcp;
    sockets.delete(this.sock);
    if (!this.buffer.length && !this.held.length) inputs.delete(this);
    events.trace('disconnected', { connection: this.number });
    events.emit('disconnected', this.client);
  }

  _onSilence() {
    const length = this._completeLength();
    // First, because the job can close the connection
    if (length < this.buffer.length) {
      this.stopTimer = this.tcp.clock.after(UNFINISHED_MS - IDLE_MS, () => this._takeJob());
    }
    this._takeJob(length);
  }

  _completeLength() {
    return completeLength(this.buffer, this.tcp.prefixes);
  }

  // Take the data out now: more may arrive while this job is rendering. hasMore: whether more follows, so that the
  // connection must stay open
  _takeJob(length = this.buffer.length, hasMore = false) {
    const { tcp, sock } = this;
    const data = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    if (sock.destroyed && !this.buffer.length && !this.held.length) tcp.inputs.delete(this);
    if (tcp.server !== this.server || !length) return;
    tcp.addJob(this, data, this.isKept || hasMore || this.buffer.length > 0);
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
  // rest. Returns what is left, or null if the connection was reset or the rest must wait.
  _makeRoom(data) {
    const { capacity, prefixes } = this.tcp;
    if (capacity.fits(data.length)) return data;
    const received = Buffer.concat([this.buffer, data]);
    const length = controlLength(received, prefixes);
    if (length === received.length && capacity.fitsAsControl(data.length)) return data;
    if (length > 0 && length < received.length) {
      const missing = Math.max(length - this.buffer.length, 0);
      if (missing && !this._add(data.subarray(0, missing))) return null;
      this._takeJob(length, true);
      const rest = data.subarray(missing);
      if (capacity.fits(rest.length)) return rest;
      data = rest;
    }
    if (this.tcp.hasJobOf(this)) this._hold(data);
    else this._refuse();
    return null;
  }

  // A tcpDelay holds jobs of this connection, such as a ~JA that makes room. So it is only known after them whether
  // this fits. All connections together can hold as much as the printer keeps.
  _hold(data) {
    const { capacity, heldBytes } = this.tcp;
    if (heldBytes + data.length > capacity.maxBytes) {
      this._refuse();
      return;
    }
    this.stopTimer(); // what is in the buffer goes on with this
    this.held = Buffer.concat([this.held, data]);
  }

  /** The jobs of this connection are handled. */
  release() {
    if (!this.held.length) return;
    const data = this.held;
    this.held = Buffer.alloc(0);
    this._accept(data);
  }

  _refuse() {
    const { capacity, events, inputs } = this.tcp;
    this.stopTimer();
    this._reset('full', this.buffer.length);
    const reason = `because the printer is full: it keeps at most ${capacity.maxBytes} bytes`;
    events.error(new Error(`The connection from ${this.client} was reset, ${reason}`));
    this._takeJob(this._completeLength());
    this.buffer = Buffer.alloc(0);
    this.held = Buffer.alloc(0);
    inputs.delete(this);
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
    this.jobs = []; // received and not handled yet: { connection, arrived, bytes, isControl, handle }
    this.stopTimer = null; // until the first of them is due, see tcpDelay
    this.connectionCount = 0; // since the start, for the numbers in trace events
  }

  get running() {
    return !!this.server?.listening;
  }

  get pendingBytes() {
    const jobs = this.jobs.reduce((sum, { bytes }) => sum + bytes, 0);
    return [...this.inputs].reduce((sum, { buffer }) => sum + buffer.length, jobs);
  }

  /** How much of that is only commands that a full printer still handles. */
  get controlBytes() {
    const { prefixes } = this;
    const waiting = this.jobs.filter((job) => job.isControl).map(({ bytes }) => bytes);
    for (const { buffer } of this.inputs) if (isControl(buffer, prefixes)) waiting.push(buffer.length);
    return waiting.reduce((sum, bytes) => sum + bytes, 0);
  }

  /** What connections hold besides, because it does not fit yet. */
  get heldBytes() {
    return [...this.inputs].reduce((sum, { held }) => sum + held.length, 0);
  }

  hasJobOf(connection) {
    return this.jobs.some((job) => job.connection === connection);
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

  addJob(connection, data, isKept) {
    const handle = () => this._handle(connection, data, isKept || connection.held.length > 0);
    this.jobs.push({
      connection,
      arrived: this.clock.now(),
      bytes: data.length,
      isControl: isControl(data, this.prefixes),
      handle,
    });
    this.handleJobs();
  }

  /**
   * Handle the jobs that are due, in the order of arrival, also between connections. The delay is read each time, so
   * that changing it also counts for what is already waiting.
   */
  handleJobs() {
    while (this.jobs.length) {
      this.stopTimer?.();
      const passed = this.clock.now() - this.jobs[0].arrived;
      const left = Number(this.configs.tcpDelay) - passed;
      if (left > 0) {
        this.stopTimer = this.clock.after(left, () => this.handleJobs(), { keepAlive: false });
        return;
      }
      const { connection, handle } = this.jobs.shift();
      handle(); // its commands count at once
      if (!this.hasJobOf(connection)) connection.release();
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
