/** Listens for clients over TCP, and answers them. See connection.js and intake.js for what happens to their data. */
const net = require('net');
const { describeRefused } = require('./capacity');
const { Connection } = require('./connection');
const { isTruthy } = require('./faults');
const { readPost } = require('./http-post');
const { Intake } = require('./intake');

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

// isLast: whether the connection is closed after it. Clients that keep connections must be told
function httpResponse(status, body, isLast) {
  const json = JSON.stringify(body);
  const headers = ['Content-Type: application/json', `Content-Length: ${Buffer.byteLength(json)}`];
  if (isLast) headers.push('Connection: close');
  return `HTTP/1.1 ${status}\r\n${headers.join('\r\n')}\r\n\r\n${json}`;
}

/**
 * - capacity   see capacity.js
 * - prefixes   those of the printer, see prefixes.js
 * - receive    async (data, job, reply, { onRefused, onTooLarge }): handles a job, whose number nextJob() gives. Calls
 *              these before it returns, see dispatcher.js
 * - events     see printer.js
 */
class TcpServer {
  constructor({ configs, clock, capacity, prefixes, nextJob, receive, events }) {
    Object.assign(this, { configs, clock, nextJob, receive, events });
    this.server = null;
    this.sockets = new Set();
    this.connectionCount = 0; // since the start, for the numbers in trace events
    this.intake = new Intake({
      configs,
      clock,
      capacity,
      prefixes,
      handle: (connection, data, isKept) => this._handle(connection, data, isKept || connection.isKept),
    });
  }

  get running() {
    return !!this.server?.listening;
  }

  /** What a recording needs to know about the connections that are open, see Connection. */
  get openConnections() {
    const open = [...this.intake.connections].filter(({ isOver, isClosed }) => !isOver && !isClosed);
    return open.map(({ number, counted, isKept }) => ({ connection: number, counted, isKept }));
  }

  /** See VirtualPrinter. */
  async start(held) {
    if (this.server) return null;
    const server = this._create(held);
    this.server = server;
    const error = held ? null : await listen(server, this.configs);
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

  /** Handle what is complete of the received data now, without waiting for a silence or tcpDelay. */
  flush() {
    this.intake.flush();
  }

  /** Also discards what was received and not handled yet. */
  stop() {
    if (!this.server) return;
    this.server.close();
    this.server = null;
    // A printer that is off must not keep printing
    for (const sock of this.sockets) sock.destroy();
    this.intake.clear();
    this.events.trace('stopped');
    this.events.emit('stopped');
  }

  /** A client has connected. counted and isKept: see Connection. Returns the number of the connection. */
  accept(sock, { counted, isKept } = {}) {
    const { clock, configs, events, intake } = this;
    this.sockets.add(sock);
    sock.on('close', () => this.sockets.delete(sock));
    return new Connection(sock, ++this.connectionCount, { intake, configs, clock, events, counted, isKept }).number;
  }

  // allowHalfOpen: a client that has finished sending still gets its replies, see Connection
  _create(server = net.createServer({ allowHalfOpen: true })) {
    server.on('connection', (sock) => {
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

  async _handle(client, data, isKept) {
    const { configs, events } = this;
    const { sock, number: connection } = client;
    const job = this.nextJob();
    events.trace('job', { job, connection, bytes: data.length });
    // The client can be gone by now
    const reply = (response, { end = false } = {}) => {
      const bytes = Buffer.from(response);
      const details = { job, connection, bytes: bytes.length };
      let result = 'sending';
      if (isTruthy(configs.tcpNoReply)) result = 'suppressed';
      else if (!sock.writable) result = 'not connected';
      events.trace('reply', { ...details, data: bytes, result });
      if (result !== 'sending') return;
      const done = (err) => events.trace('reply-sent', { ...details, ...(err && { error: err.message }) });
      if (end) sock.end(bytes, done);
      else sock.write(bytes, done);
    };

    const answer = (status, body, isLast) => reply(httpResponse(status, body, isLast), { end: isLast });

    // Labels can also be sent as the body of an HTTP POST
    const post = readPost(data);
    if (post?.problem) {
      answer('400 Bad Request', { success: false, message: post.problem }, true);
      return;
    }
    if (!post && ['Host:', 'Connection: keep-alive', 'HTTP'].every((text) => data.includes(text))) {
      events.emit('rejected');
      answer('500 Internal Server Error', { success: false, message: 'Ajax call could not be handled' }, true);
      return;
    }

    let response; // to the commands in a POST. It is part of the answer, because nothing may follow that
    const onResponse = post ? (bytes) => (response = bytes.toString()) : reply;
    let refused = 0;
    const printed = this.receive(post?.body ?? data, job, onResponse, {
      onRefused: (labels) => (refused = labels),
      // Stop at the refused label in either case. A POST has a known end and gets a 507 instead of a reset.
      onTooLarge: () => {
        if (!post) this.intake.refuse();
      },
    });
    if (post) {
      if (!isKept) client.stop(); // another one could not be answered any more
      // Before the labels are printed
      const isLast = post.isLast || !isKept;
      if (!refused) answer('200 OK', { success: true, response }, isLast);
      else {
        const message = describeRefused(refused);
        answer('507 Insufficient Storage', { success: false, message, refused, response }, isLast);
      }
    }
    await printed;
    if (!isKept) sock.end();
  }
}

module.exports = { TcpServer };
