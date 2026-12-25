const { EventEmitter } = require('events');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { ZplCommands, isTruthy } = require('./commands');
const { labelSize, render: renderHere } = require('./render');

const IDLE_MS = 100; // silence that marks the end of a job
const HTTP_POST = /^POST [^\r\n]* HTTP\/[\d.]+\r\n(?:[^\r\n]+\r\n)*\r\n/;
const EXTENSIONS = { 1: 'png', 2: 'pdf', 3: 'raw' };

// Returns the decoded text, or null when the input is not strictly base64.
// Buffer.from() silently skips invalid characters, so ZPL such as "CT~~CD,~CC^~CT~"
// (the prefix sent by Zebra drivers) would otherwise be decoded into garbage.
function decodeBase64(text) {
  const compact = text.replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return null;
  }
  return Buffer.from(compact, 'base64').toString('utf8');
}

function httpResponse(status, body) {
  const json = JSON.stringify(body);
  return `HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`;
}

/**
 * One virtual Zebra printer: a TCP server that answers commands and renders labels.
 *
 * configs is the live settings object (see defaults.js). The printer reads it when it
 * needs a setting, so change it in place. The printer itself changes `counter` and
 * `zplPrinterPaused`, and then emits `config-changed`.
 *
 * Options:
 * - display      false to skip rendering unless a label is saved as PNG or PDF
 * - labelaryUrl  base URL of a Labelary server; without it, labels are rendered offline
 * - render       replaces render() from render.js, to render in another process
 * - savePath     folder for saved labels when the settings name none
 *
 * Events:
 * - started, stopped, server-error (Error)
 * - connected (client), disconnected (client), received ({ client, bytes }), rejected
 * - command ({ command, message, response })
 * - label ({ zpl, image, width, height }), render-error (Error)
 * - saved ({ fileName, folder }), save-error (Error)
 * - config-changed
 */
class VirtualPrinter extends EventEmitter {
  constructor(configs, { display = true, labelaryUrl, render = renderHere, savePath } = {}) {
    super();
    this.configs = configs;
    this.commands = new ZplCommands(configs);
    this.display = display;
    this.labelaryUrl = labelaryUrl;
    this.render = render;
    this.savePath = savePath;
    this.server = null;
    this.sockets = new Set();
    this.queue = Promise.resolve();
    this.removed = false;
  }

  get running() {
    return !!this.server?.listening;
  }

  // Resolves to null once listening, or to an error message if the port could not be opened
  start() {
    if (this.server) return Promise.resolve(null);
    const server = net.createServer((sock) => this._handleSocket(sock, server));
    this.server = server;

    return new Promise((resolve) => {
      const fail = (err) => {
        if (this.server === server) this.server = null;
        this.emit('server-error', err);
        resolve(err.message);
      };
      server.on('error', fail);
      server.on('close', () => resolve('Stopped before it was listening'));
      server.on('listening', () => {
        this.emit('started');
        resolve(null);
      });
      try {
        server.listen(parseInt(this.configs.port, 10), this.configs.host);
      } catch (err) {
        fail(err); // e.g. port out of range
      }
    });
  }

  stop() {
    if (!this.server) return;
    this.server.close();
    this.server = null;
    for (const sock of this.sockets) sock.destroy(); // a printer that is off must not keep printing
    this.emit('stopped');
  }

  // Stop for good: labels that are still rendering are dropped
  remove() {
    this.stop();
    this.removed = true;
  }

  /**
   * Handle one job. Replies go through onResponse right away, so that a status query
   * never waits for a label to render. Resolves once every label has been handled.
   */
  async receive(data, onResponse = () => {}) {
    let text = data.toString('utf8');
    if (!/^\s*[~^]/.test(text)) {
      const decoded = decodeBase64(text);
      if (decoded && /[~^]/.test(decoded)) text = decoded;
    }

    const { commands, labelData } = this.commands.extract(text);
    let response = '';
    for (const command of commands) {
      const wasPaused = this.configs.zplPrinterPaused;
      const result = this.commands.run(command);
      if (!result) continue;
      response += result.response || '';
      if (wasPaused !== this.configs.zplPrinterPaused) this.emit('config-changed');
      this.emit('command', { command, ...result });
    }
    if (response) onResponse(Buffer.from(response, 'utf8'));

    if (!labelData.trim()) return;
    // One job at a time, so labels keep their arrival order
    this.queue = this.queue
      .then(() => this._printLabels(labelData))
      .catch((err) => console.error('Print error:', err));
    await this.queue;
  }

  async _printLabels(data) {
    for (const part of data.split(/\^XZ/i)) {
      if (!part.trim()) continue;
      if (this.removed) return;
      await this._printLabel(part.trimStart() + '^XZ');
    }
  }

  async _printLabel(zpl) {
    const settings = { ...this.configs };
    const draw = (format) => this.render(zpl, settings, { format, labelaryUrl: this.labelaryUrl });

    let image = null;
    if (this.display) {
      try {
        image = await draw('png');
      } catch (err) {
        if (!this.removed) this.emit('render-error', err);
      }
      if (this.removed) return;
      if (image) this.emit('label', { zpl, image, ...labelSize(settings) });
    }

    const extension = EXTENSIONS[settings.filetype];
    if (!isTruthy(settings.saveLabels) || !extension) return;
    if (this.display && !image && extension !== 'raw') return; // already reported
    try {
      let content = zpl;
      if (extension === 'png') content = image || (await draw('png'));
      if (extension === 'pdf') content = await draw('pdf');
      if (!this.removed) this._save(content, extension, settings.path);
    } catch (err) {
      this.emit('save-error', err);
    }
  }

  _save(content, extension, configuredPath) {
    // The desktop app stores settings as text, so an unset path can be "null"
    const folder = configuredPath && configuredPath !== 'null' ? configuredPath : this.savePath;
    if (!folder) throw new Error('No folder is set for saved labels');
    fs.mkdirSync(folder, { recursive: true });

    // Continue after files that are already there instead of overwriting them
    let last = parseInt(this.configs.counter, 10) || 0;
    if (this.numberedFolder !== folder) {
      for (const file of fs.readdirSync(folder)) {
        const match = /^LBL(\d+)\./.exec(file);
        if (match) last = Math.max(last, parseInt(match[1], 10));
      }
      this.numberedFolder = folder;
    }
    const fileName = `LBL${String(last + 1).padStart(6, '0')}.${extension}`;
    fs.writeFileSync(path.join(folder, fileName), content);
    this.configs.counter = last + 1;
    this.emit('config-changed');
    this.emit('saved', { fileName, folder });
  }

  _handleSocket(sock, server) {
    const client = `${sock.remoteAddress}:${sock.remotePort}`;
    const keepConnection = isTruthy(this.configs.keepTcpSocket);
    let buffer = Buffer.alloc(0);
    let timer = null;

    this.sockets.add(sock);
    this.emit('connected', client);

    sock.on('data', (data) => {
      buffer = Buffer.concat([buffer, data]);
      this.emit('received', { client, bytes: buffer.length });
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Take the data out now: more may arrive while this job is rendering
        const job = buffer;
        buffer = Buffer.alloc(0);
        if (this.server === server) this._handleJob(sock, job, keepConnection);
      }, IDLE_MS);
    });
    sock.on('close', () => {
      this.sockets.delete(sock);
      this.emit('disconnected', client);
    });
    sock.on('error', (err) => console.error('Socket error:', err.message));
  }

  async _handleJob(sock, job, keepConnection) {
    let text = job.toString('utf8');

    // Labels can also be sent as the body of an HTTP POST
    if (HTTP_POST.test(text)) {
      sock.end(httpResponse('200 OK', { success: true }));
      text = text.replace(HTTP_POST, '');
    } else if (text.includes('Host:') && text.includes('Connection: keep-alive') && text.includes('HTTP')) {
      this.emit('rejected');
      sock.end(httpResponse('500 Internal Server Error', { success: false, message: 'Ajax call could not be handled' }));
      return;
    }

    await this.receive(text, (response) => {
      if (sock.writable) sock.write(response);
    });
    if (!keepConnection) sock.end();
  }
}

module.exports = { VirtualPrinter };
