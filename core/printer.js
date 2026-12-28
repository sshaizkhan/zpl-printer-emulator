const { EventEmitter } = require('events');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { check } = require('./check');
const { ZplCommands } = require('./commands');
const { MAX_COPIES, advanceSerials, printQuantity } = require('./copies');
const { heldBy, isTruthy } = require('./faults');
const { splitFormats } = require('./formats');
const { imageSource, toGraphic } = require('./images');
const { drawPiece } = require('./pieces');
const { labelSize, render: renderHere } = require('./render');
const { Storage, partsOf, withoutFonts } = require('./storage');

const IDLE_MS = 100; // silence that marks the end of a job
const UNFINISHED_MS = 3000; // the same, for a label without its ^XZ or a part of a command
const HTTP_POST = /^POST [^\r\n]* HTTP\/[\d.]+\r\n(?:[^\r\n]+\r\n)*\r\n/;
const ONLY_PREFIXES = /^(?=.*C[CDT])(?:\s|\^X[AZ]|[\^~]C(?:C\^|T~|D,))*$/is; // told when they change
// Commands that can go on: ~HQ is part of ~HQES, and a character follows ^CC
const PARTIAL_COMMAND = /[\^~](?:[A-Z]?|HQ[A-Z]?|C[CTD])$/i;
const REFUSED = 'refused';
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

const lastOf = (zpl, command) => Math.max(zpl.lastIndexOf(command), zpl.lastIndexOf(command.toLowerCase()));

const countCopies = (sum, { copies, printed }) => sum + copies - printed;

// Whether ZPL stops in the middle of a label
const isUnfinished = (zpl) => lastOf(zpl, '^XA') > lastOf(zpl, '^XZ');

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

// Returns false if the file exists: other printers can save to the same folder
function writeNew(file, content) {
  try {
    fs.writeFileSync(file, content, { flag: 'wx' });
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
}

// The amount if a limit is set, and more than that otherwise
const limitOf = (value) => (Number(value) > 0 ? Number(value) : Infinity);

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
 * While a fault such as paper out is set, labels wait. They print once every fault is cleared.
 *
 * tcpDelay, tcpNoReply and tcpDropAfter simulate a bad connection. They only affect data that
 * arrives over TCP, not receive().
 *
 * What does not fit within maxPendingBytes and maxWaitingLabels is refused with a render-error: a label, or
 * a TCP connection that sends too much. What was accepted before stays.
 *
 * Options:
 * - display      false to skip rendering unless a label is saved as PNG or PDF
 * - labelaryUrl  base URL of a Labelary server; without it, labels are rendered offline
 * - render       replaces render() from render.js, to render in another process
 * - savePath     folder for saved labels when the settings name none
 * - files        what is on its drives at the start: storedFiles of an earlier printer
 * - waiting      labels that it prints first: waitingLabels of an earlier printer. Call update() to start.
 *
 * Events:
 * - started, stopped, server-error (Error)
 * - connected (client), disconnected (client), received ({ client, bytes }), rejected
 * - dropped ({ client, bytes }) when tcpDropAfter resets a connection
 * - command ({ command, message, response })
 *   Also for files that are stored or deleted, and for ZPL that prints nothing: only
 *   ^XA...^XZ with something to print is a label
 * - label ({ zpl, image, width, height }) for each copy, render-error (Error)
 *   zpl also contains the stored formats and graphics that the label recalls, but no fonts, and has the usual
 *   prefixes
 * - status ({ waiting, heldBy, full }) when printing stops or resumes, and for each label held
 * - saved ({ fileName, folder }), save-error (Error)
 * - config-changed
 * - files-changed: save storedFiles to give them to the printer after a restart
 * - waiting-changed: the same for waitingLabels. Not for labels that are printed right away.
 */
class VirtualPrinter extends EventEmitter {
  constructor(configs, { display = true, labelaryUrl, render = renderHere, savePath, files, waiting = [] } = {}) {
    super();
    this.configs = configs;
    this.commands = new ZplCommands(configs);
    this.display = display;
    this.labelaryUrl = labelaryUrl;
    this.render = render;
    this.savePath = savePath;
    this.server = null;
    this.sockets = new Set();
    this.inputs = new Set(); // { buffer } with what arrived and is no job yet, for each connection
    this.tcpJobs = []; // received over TCP and not handled yet: { arrived, bytes, handle }
    this.tcpTimer = null; // until the first of them is due, see tcpDelay
    this.storage = new Storage(files, () => this.removed || this.emit('files-changed'));
    // Labels that are not printed yet, see _addLabels()
    this.waiting = waiting.map((label) => ({
      ...label,
      bytes: label.parts.at(-1).length,
      ready: Promise.resolve(),
      settle: () => {},
    }));
    this.waitingBytes = this.waiting.reduce((sum, { bytes }) => sum + bytes, 0); // without what they recall
    this.waitingSaved = waiting.length > 0; // whether waitingLabels had labels when they were last announced
    this.waitingChanged = false; // since then
    this.odometer = { labels: 0, inches: 0 }; // printed since the start
    this.printing = null; // promise while labels are being printed
    this.lastStatus = JSON.stringify({ waiting: 0, heldBy: [] });
    this.removed = false;
  }

  get running() {
    return !!this.server?.listening;
  }

  // Formats, graphics and images that a printer keeps when it is switched off
  get storedFiles() {
    return this.storage.kept;
  }

  // Labels to print after a restart: { parts, media, copies, pauseEvery, perSerial, printed }. The last of the parts
  // is the label, and those before it are the graphics and fonts that it recalls.
  get waitingLabels() {
    return this.waiting
      .filter(({ parts }) => parts)
      .map(({ parts, media, copies, pauseEvery, perSerial, printed }) => ({
        parts,
        media,
        copies,
        pauseEvery,
        perSerial,
        printed,
      }));
  }

  // heldBy lists the settings that stop the printer, e.g. ['zplPaperOut']. full is only there if it is true.
  get status() {
    const { waiting, isFull } = this;
    return { waiting: waiting.reduce(countCopies, 0), heldBy: heldBy(this.configs), ...(isFull && { full: true }) };
  }

  get isFull() {
    return this.waiting.reduce(countCopies, 0) >= limitOf(this.configs.maxWaitingLabels);
  }

  // Of ZPL that is not printed yet
  get pendingBytes() {
    const sum = (list, bytesOf) => [...list].reduce((total, item) => total + bytesOf(item), 0);
    return (
      this.waitingBytes + sum(this.tcpJobs, ({ bytes }) => bytes) + sum(this.inputs, ({ buffer }) => buffer.length)
    );
  }

  // Resolves to null once listening, or to an error message if the port could not be opened
  start() {
    if (this.server) return Promise.resolve(null);
    if (this.removed) return Promise.resolve('The printer was removed');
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
    // A printer that is off must not keep printing
    for (const sock of this.sockets) sock.destroy();
    clearTimeout(this.tcpTimer);
    this.tcpJobs = [];
    this.inputs.clear();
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
   * never waits for a label to render. Resolves once every label is printed or held, to how many were refused
   * because the printer is full.
   */
  async receive(data, onResponse = () => {}) {
    const { prefixes } = this.commands;
    let sent = data.toString('utf8');
    if (!prefixes.startsCommand(sent)) {
      const decoded = decodeBase64(sent);
      if (decoded && (decoded.includes(prefixes.current.CC) || decoded.includes(prefixes.current.CT))) sent = decoded;
    }
    const before = prefixes.description;
    const { zpl: text } = prefixes.normalize(sent);
    if (prefixes.description !== before) this.emit('command', { command: '^CC', message: prefixes.description });

    let response = '';
    let labelData = '';
    const labels = [];
    let hasQuery = false; // a query such as ^HH was taken out of the current label
    // A command applies to the labels before it, not to those after it
    const parts = this.commands.split(text);
    for (const [i, part] of parts.entries()) {
      if (i % 2 === 0) {
        labelData += part;
        // ^XA^HH^XZ is not a label: only ^XA^XZ is left of it
        if (hasQuery) labelData = labelData.replace(/^\s*\^XA\s*\^XZ/i, '');
        if (/\^XZ/i.test(part)) hasQuery = false;
        if (i === parts.length - 1) break;
        const end = isUnfinished(labelData) ? labelData.toUpperCase().lastIndexOf('^XA') : labelData.length;
        labels.push(...this._addLabels(labelData.slice(0, end)));
        labelData = labelData.slice(end);
      } else {
        if (part.startsWith('^')) hasQuery = true;
        response += this._runCommand(part);
      }
    }
    labels.push(...this._addLabels(labelData)); // what follows the last command
    if (response) onResponse(Buffer.from(response, 'utf8'));

    this._continuePrinting();
    const results = await Promise.all(labels);
    return results.filter((result) => result === REFUSED).length;
  }

  /** Find mistakes in ZPL without printing it, see check(). It can recall what the printer has stored. */
  check(zpl) {
    const { media, prefixes } = this.commands;
    const { configs, storage } = this;
    return check(zpl, { configs, storage: storage.clone(), media: media.clone(), prefixes: prefixes.clone() });
  }

  /** What is stored on the drives: [{ name: 'E:LOGO.GRF', size }], with the size in bytes. */
  get files() {
    return [...this.storage.files].map(([name, { size }]) => ({ name, size }));
  }

  /**
   * Draw fields without printing them, for the label designer. zpls are labels with one field each, and width
   * and height are the size of the label in dots. Resolves to what drawPiece() does for each.
   */
  async draw(zpls, { width, height }) {
    const { configs, storage } = this;
    const pieces = [];
    for (const zpl of zpls) {
      await new Promise(setImmediate); // so that the printer can answer meanwhile
      pieces.push(await drawPiece(zpl, { storage, density: configs.density, width, height }));
    }
    return pieces;
  }

  // Call after changing configs: handles delayed data that is now due, and prints the waiting
  // labels if nothing holds them any more
  update() {
    this._handleTcpJobs();
    this._continuePrinting();
  }

  _continuePrinting() {
    this.printing ??= this._printWaiting();
    this._reportStatus();
  }

  // Labels that are printed right away are not worth saving
  _announceWaiting() {
    const isHeld = this.waiting.length > 0 && heldBy(this.configs).length > 0;
    if (this.removed || !this.waitingChanged || !(isHeld || this.waitingSaved)) return;
    this.waitingChanged = false;
    this.waitingSaved = this.waiting.length > 0;
    this.emit('waiting-changed');
  }

  _runCommand(command) {
    const wasPaused = this.configs.zplPrinterPaused;
    const [first] = this.waiting;
    const result = this.commands.run(command, {
      waiting: this.waiting.length,
      isFull: this.isFull,
      copiesLeft: first?.printed ? first.copies - first.printed : 0,
      odometer: this.odometer,
      storage: this.storage,
    });
    if (!result) return '';
    if (command === '~JA') this._cancelWaiting();
    if (wasPaused !== this.configs.zplPrinterPaused) this.emit('config-changed');
    this.emit('command', { command: command.trim(), ...result });
    return result.response || '';
  }

  // Returns a promise per label, which resolves once it is printed, held or cancelled
  _addLabels(data) {
    const labels = []; // and images
    for (const { zpl: sent, error } of splitFormats(data)) {
      if (error) {
        this.emit('render-error', new Error(error));
        continue;
      }
      const { zpl, graphics, prints, images, messages, errors } = this.storage.process(sent);
      for (const message of errors) this.emit('render-error', new Error(message));
      for (const message of messages) this.emit('command', message);
      const { media, changes, warnings } = this.commands.media.read(zpl ?? '');
      const parts = partsOf(zpl, graphics);
      for (const image of images) labels.push(this._storeImage(image, parts, media));
      if (prints) {
        for (const warning of warnings) this.emit('command', warning);
        const { requested, ...quantity } = printQuantity(zpl);
        if (requested > MAX_COPIES) {
          const message = `Only ${MAX_COPIES} of ${requested} copies are printed`;
          this.emit('command', { command: '^PQ', message });
        }
        const problem = this._noRoomFor(quantity.copies, zpl.length);
        if (problem) {
          this.emit('render-error', new Error(`A label is not printed, because the printer is full: ${problem}`));
          labels.push(REFUSED);
          continue;
        }
        const job = { media, ...quantity, printed: 0 };
        labels.push(new Promise((settle) => (job.settle = settle)));
        job.ready = parts.then((ready) => {
          job.parts = ready;
          this.waitingChanged = true;
          this._announceWaiting();
        });
        this.waiting.push(job);
        this.waitingBytes += zpl.length;
        job.bytes = zpl.length;
      } else if (changes.length) {
        for (const change of changes) this.emit('command', change);
      } else if (zpl && !messages.length && !errors.length && !images.length && !ONLY_PREFIXES.test(zpl)) {
        this.emit('command', { command: shorten(zpl.trim()), message: 'Ignored, it prints nothing' });
      }
    }
    return labels;
  }

  // Returns null if a label fits
  _noRoomFor(copies, bytes) {
    const maxLabels = limitOf(this.configs.maxWaitingLabels);
    const { waiting } = this.status;
    if (waiting + copies > maxLabels) return `${waiting} of at most ${maxLabels} labels wait, and it has ${copies}`;
    const maxBytes = limitOf(this.configs.maxPendingBytes);
    if (this.pendingBytes + bytes > maxBytes) return `it keeps at most ${maxBytes} bytes, and the label has ${bytes}`;
    return null;
  }

  // ^IS. parts is a promise, see partsOf(). Resolves once the image is rendered, also while a fault holds labels.
  async _storeImage(path, parts, forMedia) {
    const { media } = this.commands;
    const settings = media.imageSettingsFor(forMedia);
    const { error, key, ready } = this.storage.addImage(path, media.dotsFor(forMedia), async (name) => {
      const image = await this.render(imageSource((await parts).join('\n')), settings, {
        format: 'png',
        labelaryUrl: this.labelaryUrl,
      });
      return `~DG${name},${toGraphic(image)}`;
    });
    if (!error) this.emit('command', { command: '^IS', message: `Stored as ${key}` });
    const problem = error ? new Error(error) : await ready;
    if (problem && !this.removed) this.emit('render-error', problem);
  }

  _cancelWaiting() {
    for (const { settle } of this.waiting.splice(0)) settle();
    this.waitingBytes = 0;
    this.waitingChanged = true;
    this._announceWaiting();
  }

  // One label at a time, so they keep their arrival order
  async _printWaiting() {
    await null; // let update() store the promise first
    while (this.waiting.length && !heldBy(this.configs).length) {
      const job = this.waiting[0];
      await job.ready;
      const zpl = advanceSerials(job.parts.join('\n'), Math.floor(job.printed / job.perSerial));
      await this._printLabel(zpl, job).catch((err) => console.error('Print error:', err));
      this.odometer.labels++;
      this.odometer.inches += labelSize(this.commands.media.settingsFor(job.media)).height;
      job.printed++;
      this.waitingChanged = true;
      if (this.waiting[0] !== job) continue; // cancelled meanwhile
      if (job.printed === job.copies) {
        this.waiting.shift();
        this.waitingBytes -= job.bytes;
        job.settle();
      } else if (job.pauseEvery && job.printed % job.pauseEvery === 0) {
        this.configs.zplPrinterPaused = true;
        this.emit('config-changed');
      } else {
        await new Promise(setImmediate); // so that ~JA can stop many copies
      }
      this._announceWaiting();
    }
    this.printing = null;
    for (const { settle } of this.waiting) settle(); // held
    this._announceWaiting();
    this._reportStatus();
  }

  // Labels on their way to print are not reported, only those that are held
  _reportStatus() {
    if (this.removed) return;
    const { status } = this;
    if (!status.heldBy.length) status.waiting = 0;
    if (this.lastStatus === JSON.stringify(status)) return;
    this.lastStatus = JSON.stringify(status);
    this.emit('status', status);
  }

  // job remembers what was rendered last, because most copies are the same
  async _printLabel(zpl, job) {
    const { media } = this.commands;
    const settings = media.settingsFor(job.media);
    const toRender = media.addPrintWidth(zpl, job.media);
    const draw = async (format) => {
      const { density, width, height, unit } = settings;
      const key = JSON.stringify([zpl, density, width, height, unit]);
      if (job.last?.key !== key) job.last = { key };
      job.last[format] ??= await this.render(toRender, settings, { format, labelaryUrl: this.labelaryUrl });
      return job.last[format];
    };

    let image = null;
    if (this.display) {
      try {
        image = await draw('png');
      } catch (err) {
        if (!this.removed) this.emit('render-error', err);
      }
      if (this.removed) return;
      if (image) this.emit('label', { zpl: withoutFonts(zpl), image, ...labelSize(settings) });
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
    const folder = configuredPath || this.savePath;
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
    let fileName;
    do {
      last++;
      fileName = `LBL${String(last).padStart(6, '0')}.${extension}`;
    } while (!writeNew(path.join(folder, fileName), content));
    this.configs.counter = last;
    this.emit('config-changed');
    this.emit('saved', { fileName, folder });
  }

  _handleSocket(sock, server) {
    const client = `${sock.remoteAddress}:${sock.remotePort}`;
    const keepConnection = isTruthy(this.configs.keepTcpSocket);
    const input = { buffer: Buffer.alloc(0) };
    let timer = null;
    let counted = 0; // bytes since tcpDropAfter was set

    const takeJob = (length = input.buffer.length) => {
      // Take the data out now: more may arrive while this job is rendering
      const job = input.buffer.subarray(0, length);
      input.buffer = input.buffer.subarray(length);
      if (sock.destroyed && !input.buffer.length) this.inputs.delete(input);
      if (this.server !== server || !length) return;
      const keepOpen = keepConnection || input.buffer.length > 0;
      const handle = () => this._handleJob(sock, job, keepOpen);
      this.tcpJobs.push({ arrived: performance.now(), bytes: job.length, handle });
      this._handleTcpJobs();
    };
    const completeBytes = () => completeLength(input.buffer, this.commands.prefixes);
    const onSilence = () => {
      const length = completeBytes();
      // First, because the job can close the connection
      if (length < input.buffer.length) timer = setTimeout(takeJob, UNFINISHED_MS - IDLE_MS);
      takeJob(length);
    };

    this.sockets.add(sock);
    this.inputs.add(input);
    this.emit('connected', client);

    sock.on('data', (data) => {
      const maxBytes = limitOf(this.configs.maxPendingBytes);
      if (this.pendingBytes + data.length > maxBytes) {
        clearTimeout(timer);
        sock.resetAndDestroy();
        const message = `The connection from ${client} was reset, because the printer is full: it keeps at most ${maxBytes} bytes`;
        this.emit('render-error', new Error(message));
        takeJob(completeBytes());
        input.buffer = Buffer.alloc(0);
        this.inputs.delete(input);
        return;
      }
      const limit = Number(this.configs.tcpDropAfter);
      const room = limit > 0 ? Math.max(limit - counted, 0) : Infinity;
      counted = limit > 0 ? counted + data.length : 0;
      input.buffer = Buffer.concat([input.buffer, data.subarray(0, room)]);
      this.emit('received', { client, bytes: input.buffer.length });
      clearTimeout(timer);
      if (data.length >= room) {
        // What came before the cut has reached the printer, so its complete labels are printed
        sock.resetAndDestroy();
        this.emit('dropped', { client, bytes: limit });
        takeJob();
        return;
      }
      timer = setTimeout(onSilence, IDLE_MS);
    });
    sock.on('close', () => {
      this.sockets.delete(sock);
      if (!input.buffer.length) this.inputs.delete(input);
      this.emit('disconnected', client);
    });
    sock.on('error', (err) => console.error('Socket error:', err.message));
  }

  // In the order of arrival, also between connections. The delay is read each time, so that
  // changing it also counts for what is already waiting.
  _handleTcpJobs() {
    clearTimeout(this.tcpTimer);
    while (this.tcpJobs.length) {
      const passed = performance.now() - this.tcpJobs[0].arrived;
      const left = Number(this.configs.tcpDelay) - passed;
      if (left > 0) {
        this.tcpTimer = setTimeout(() => this._handleTcpJobs(), left).unref();
        return;
      }
      this.tcpJobs.shift().handle();
    }
  }

  async _handleJob(sock, job, keepConnection) {
    let text = job.toString('utf8');
    // The client can be gone by now
    const canReply = () => sock.writable && !isTruthy(this.configs.tcpNoReply);

    // Labels can also be sent as the body of an HTTP POST
    if (HTTP_POST.test(text)) {
      if (canReply()) sock.end(httpResponse('200 OK', { success: true }));
      text = text.replace(HTTP_POST, '');
    } else if (text.includes('Host:') && text.includes('Connection: keep-alive') && text.includes('HTTP')) {
      this.emit('rejected');
      const answer = { success: false, message: 'Ajax call could not be handled' };
      if (canReply()) sock.end(httpResponse('500 Internal Server Error', answer));
      return;
    }

    await this.receive(text, (response) => {
      if (canReply()) sock.write(response);
    });
    if (!keepConnection) sock.end();
  }
}

module.exports = { VirtualPrinter };
