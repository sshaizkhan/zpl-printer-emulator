const { EventEmitter } = require('events');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { ZplCommands } = require('./commands');
const { heldBy, isTruthy } = require('./faults');
const { splitFormats } = require('./formats');
const { labelSize, render: renderHere } = require('./render');

const IDLE_MS = 100; // silence that marks the end of a job
const UNFINISHED_MS = 3000; // the same, while a label has not reached its ^XZ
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

// Whether data stops in the middle of a label
function isUnfinished(data) {
  const last = (command) => Math.max(data.lastIndexOf(command), data.lastIndexOf(command.toLowerCase()));
  return last('^XA') > last('^XZ');
}

const shorten = (zpl) => (zpl.length > 40 ? `${zpl.slice(0, 40)}...` : zpl);

function httpResponse(status, body) {
  const json = JSON.stringify(body);
  return `HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`;
}

/**
 * One virtual Zebra printer: a TCP server that answers commands and renders labels.
 *
 * configs is the live settings object (see defaults.js). The printer reads it when it
 * needs a setting, so change it in place, then call update(). The printer itself changes
 * `counter` and `zplPrinterPaused`, and then emits `config-changed`.
 *
 * While a fault such as paper out is set, labels wait in memory. They print once every
 * fault is cleared.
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
 *   Also for ZPL that prints nothing: only ^XA...^XZ with something to print is a label
 * - label ({ zpl, image, width, height }), render-error (Error)
 * - status ({ waiting, heldBy }) when printing stops or resumes, and for each label held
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
    this.waiting = []; // { zpl, settle }: labels that are not printed yet
    this.odometer = { labels: 0, inches: 0 }; // printed since the start
    this.printing = null; // promise while labels are being printed
    this.busy = false; // a label is being printed right now
    this.lastStatus = JSON.stringify({ waiting: 0, heldBy: [] });
    this.removed = false;
  }

  get running() {
    return !!this.server?.listening;
  }

  // heldBy lists the settings that stop the printer, e.g. ['zplPaperOut']
  get status() {
    return { waiting: this.waiting.length + (this.busy ? 1 : 0), heldBy: heldBy(this.configs) };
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
    this._cancelWaiting();
  }

  /**
   * Handle one job. Replies go through onResponse right away, so that a status query
   * never waits for a label to render. Resolves once every label is printed or held.
   */
  async receive(data, onResponse = () => {}) {
    let text = data.toString('utf8');
    if (!/^\s*[~^]/.test(text)) {
      const decoded = decodeBase64(text);
      if (decoded && /[~^]/.test(decoded)) text = decoded;
    }

    let response = '';
    let labelData = '';
    const labels = [];
    let hasQuery = false; // a query such as ^HH was taken out of the current label
    // A command applies to the labels before it, not to those after it
    for (const [i, part] of this.commands.split(text).entries()) {
      if (i % 2 === 0) {
        labelData += part;
        // ^XA^HH^XZ is not a label: only ^XA^XZ is left of it
        if (hasQuery) labelData = labelData.replace(/^\s*\^XA\s*\^XZ/i, '');
        if (/\^XZ/i.test(part)) hasQuery = false;
        const end = labelData.toUpperCase().lastIndexOf('^XZ') + 3;
        if (end > 2) labels.push(...this._addLabels(labelData.slice(0, end)));
        if (end > 2) labelData = labelData.slice(end);
      } else {
        if (part.startsWith('^')) hasQuery = true;
        response += this._runCommand(part);
      }
    }
    labels.push(...this._addLabels(labelData)); // what follows the last ^XZ
    if (response) onResponse(Buffer.from(response, 'utf8'));

    this.update();
    await Promise.all(labels);
  }

  // Call after changing configs: prints the waiting labels if nothing holds them any more
  update() {
    this.printing ??= this._printWaiting();
    this._reportStatus();
  }

  _runCommand(command) {
    const wasPaused = this.configs.zplPrinterPaused;
    const result = this.commands.run(command, { waiting: this.status.waiting, odometer: this.odometer });
    if (!result) return '';
    if (command === '~JA') this._cancelWaiting();
    if (wasPaused !== this.configs.zplPrinterPaused) this.emit('config-changed');
    this.emit('command', { command: command.trim(), ...result });
    return result.response || '';
  }

  // Returns a promise per label, which resolves once it is printed, held or cancelled
  _addLabels(data) {
    const labels = [];
    for (const { label, ignored, error } of splitFormats(data)) {
      if (label) labels.push(new Promise((settle) => this.waiting.push({ zpl: label, settle })));
      else if (error) this.emit('render-error', new Error(error));
      else this.emit('command', { command: shorten(ignored), message: 'Ignored, it prints nothing' });
    }
    return labels;
  }

  _cancelWaiting() {
    for (const { settle } of this.waiting.splice(0)) settle();
  }

  // One label at a time, so they keep their arrival order
  async _printWaiting() {
    await null; // let update() store the promise first
    while (this.waiting.length && !heldBy(this.configs).length) {
      const { zpl, settle } = this.waiting.shift();
      this.busy = true;
      await this._printLabel(zpl).catch((err) => console.error('Print error:', err));
      this.busy = false;
      this.odometer.labels++;
      this.odometer.inches += labelSize(this.configs).height;
      settle();
    }
    this.printing = null;
    for (const { settle } of this.waiting) settle(); // held
    this._reportStatus();
  }

  // Labels on their way to print are not reported, only those that are held
  _reportStatus() {
    if (this.removed) return;
    const { waiting, heldBy: faults } = this.status;
    const status = { waiting: faults.length ? waiting : 0, heldBy: faults };
    if (this.lastStatus === JSON.stringify(status)) return;
    this.lastStatus = JSON.stringify(status);
    this.emit('status', status);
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
      const silence = isUnfinished(buffer) ? UNFINISHED_MS : IDLE_MS;
      timer = setTimeout(() => {
        // Take the data out now: more may arrive while this job is rendering
        const job = buffer;
        buffer = Buffer.alloc(0);
        if (this.server === server) this._handleJob(sock, job, keepConnection);
      }, silence);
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
      sock.end(
        httpResponse('500 Internal Server Error', { success: false, message: 'Ajax call could not be handled' })
      );
      return;
    }

    await this.receive(text, (response) => {
      if (sock.writable) sock.write(response);
    });
    if (!keepConnection) sock.end();
  }
}

module.exports = { VirtualPrinter };
