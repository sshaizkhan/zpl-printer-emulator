const { EventEmitter } = require('events');
const fs = require('fs');
const net = require('net');
const { randomUUID } = require('crypto');
const path = require('path');
const { check } = require('./check');
const { realClock } = require('./clock');
const { CONTROL_COMMANDS, ZplCommands } = require('./commands');
const { MAX_COPIES, advanceSerials, printQuantity } = require('./copies');
const { heldBy, isTruthy } = require('./faults');
const { splitFormats } = require('./formats');
const { imageSource, toGraphic } = require('./images');
const { LabelSensor } = require('./label-sensor');
const { drawPiece } = require('./pieces');
const { PrintQueue } = require('./print-queue');
const { labelSize, render: renderHere } = require('./render');
const { Scenario } = require('./scenario');
const { Storage, partsOf, withoutFonts } = require('./storage');
const { pickSettings } = require('./trace');

const IDLE_MS = 100; // silence that marks the end of a job
const UNFINISHED_MS = 3000; // the same, for a label without its ^XZ or a part of a command
const HTTP_POST = /^POST [^\r\n]* HTTP\/[\d.]+\r\n(?:[^\r\n]+\r\n)*\r\n/;
const ONLY_PREFIXES = /^(?=.*C[CDT])(?:\s|\^X[AZ]|[\^~]C(?:C\^|T~|D,))*$/is; // told when they change
// Commands that can go on: ~HQ is part of ~HQES, and a character follows ^CC
const PARTIAL_COMMAND = /[\^~](?:[A-Z]?|HQ[A-Z]?|C[CTD])$/i;
const PARTIAL_CONTROL = /^(?:~[A-Z]?|![^^~]*)$/i; // the start of one of CONTROL_COMMANDS
const CONTROL_BYTES = 1024; // more than maxPendingBytes, only for these commands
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

// How many bytes are commands that a full printer still handles, up to the first other data
function controlLength(data, prefixes) {
  const text = data.subarray(0, CONTROL_BYTES).toString('latin1');
  const { zpl, toOriginal } = prefixes.clone().normalize(text);
  const [{ length }] = CONTROL_COMMANDS.exec(zpl);
  return length === zpl.length || PARTIAL_CONTROL.test(zpl.slice(length)) ? text.length : toOriginal(length);
}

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

const isSet = (value) => value !== null && value !== undefined;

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
 * `counter`, `zplPrinterPaused` and `labelsLeft`, and then emits `config-changed`.
 *
 * While a fault such as paper out is set, labels wait. They print once every fault is cleared. They also wait
 * for a new roll, see refill(), and with labelSensor for takeLabel() or startPrint().
 *
 * With simulateSpeed, a copy is only printed once it is all the way out of the printer. One that has started is
 * finished, whatever stops the printer meanwhile.
 *
 * tcpDelay, tcpNoReply and tcpDropAfter simulate a bad connection. They only affect data that
 * arrives over TCP, not receive().
 *
 * What does not fit within maxPendingBytes and maxWaitingLabels is refused with a render-error: a label, or
 * a TCP connection that sends too much. What was accepted before stays. Commands such as ~HS, ~PS and ~JA still work.
 *
 * Options:
 * - display      false to skip rendering unless a label is saved as PNG or PDF
 * - labelaryUrl  base URL of a Labelary server; without it, labels are rendered offline
 * - render       replaces render() from render.js, to render in another process
 * - savePath     folder for saved labels when the settings name none
 * - files        what is on its drives at the start: storedFiles of an earlier printer
 * - clock        the time, see clock.js
 * - memory       what else an earlier printer remembered: its memory
 * - waiting      labels that it prints first: waitingLabels of an earlier printer. Call update() to start.
 *
 * Events:
 * - started, stopped, server-error (Error)
 * - connected (client), disconnected (client), received ({ client, bytes }), rejected
 * - dropped ({ client, bytes }) when tcpDropAfter resets a connection
 * - command ({ command, message, response })
 *   Also for files that are stored or deleted, and for ZPL that prints nothing: only
 *   ^XA...^XZ with something to print is a label
 * - label ({ id, zpl, image, width, height, queued, started }) when a copy is printed, render-error (Error)
 *   queued and started are times in milliseconds. A label that waited over a restart was queued then.
 *   zpl also contains the stored formats and graphics that the label recalls, but no fonts, and has the usual
 *   prefixes
 * - status ({ waiting, heldBy, full, labelsLeft, presented }) when printing stops or resumes, and for each label held
 * - saved ({ fileName, folder }), save-error (Error)
 * - config-changed
 * - files-changed: save storedFiles to give them to the printer after a restart
 * - waiting-changed: the same for waitingLabels. Not for labels that are printed right away.
 * - trace: everything in detail, see trace.js
 */
class VirtualPrinter extends EventEmitter {
  constructor(
    configs,
    { display = true, labelaryUrl, render = renderHere, savePath, files, clock, memory, waiting = [] } = {}
  ) {
    super();
    this.configs = configs;
    this.commands = new ZplCommands(configs);
    this.display = display;
    this.labelaryUrl = labelaryUrl;
    this.render = render;
    this.savePath = savePath;
    this.clock = clock ?? realClock;
    this.server = null;
    this.sockets = new Set();
    this.inputs = new Set(); // { buffer } with what arrived and is no job yet, for each connection
    this.tcpJobs = []; // received over TCP and not handled yet: { arrived, bytes, handle }
    this.stopTcpTimer = null; // until the first of them is due, see tcpDelay
    this.storage = new Storage(files, () => this.removed || this.emit('files-changed'));
    // Labels that are not printed yet, see _addLabels()
    this.queue = new PrintQueue(
      waiting.map((label) => ({
        ...label,
        bytes: Buffer.byteLength(label.parts.at(-1)),
        queued: this.clock.now(),
        ready: Promise.resolve(),
        settle: () => {},
      }))
    );
    this.waitingSaved = waiting.length > 0; // whether waitingLabels had labels when they were last announced
    this.waitingChanged = false; // since then
    this.printing = null; // promise while labels are being printed
    this.finishFeeding = null; // ends the wait for a label that comes out of the printer
    const { sgd } = this.commands;
    this.sensor = new LabelSensor(
      () => isTruthy(configs.labelSensor),
      () => sgd.get('media.printmode')
    );
    this.scenario = null; // the last one, see runScenario()
    this.connectionCount = 0; // since the start, like the next two. They are the numbers in trace events.
    this.jobCount = 0;
    this.labelCount = 0;
    this.tracedSettings = pickSettings(configs);
    this._remember(memory);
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
    return this.queue.jobs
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

  /** What a printer forgets when it is switched off: what ZPL has set, and how much it has printed. */
  get memory() {
    const { media, prefixes, sgd } = this.commands;
    const { printWidth, length, lengthForAll, typeBefore, paper } = media;
    return {
      media: { printWidth, length, lengthForAll, typeBefore, paper },
      prefixes: { current: prefixes.current, saved: prefixes.saved },
      sgd: { ...sgd.values },
      odometer: { ...this.odometer },
      lastLabel: this.sensor.lastLabel,
    };
  }

  _remember({ media, prefixes, sgd, odometer, lastLabel } = {}) {
    Object.assign(this.commands.media, media);
    Object.assign(this.commands.prefixes, prefixes);
    Object.assign(this.commands.sgd.values, sgd);
    this.odometer = { labels: 0, inches: 0, ...odometer }; // printed since the start
    this.sensor.lastLabel = lastLabel ?? null;
  }

  _trace(type, details) {
    if (this.listenerCount('trace')) this.emit('trace', { type, ...details });
  }

  // by: who has changed settings since the last time
  _traceSettings(by) {
    const before = this.tracedSettings;
    this.tracedSettings = pickSettings(this.configs);
    const changes = Object.entries(this.tracedSettings).filter(([key, value]) => String(value) !== String(before[key]));
    if (changes.length) this._trace('settings', { by, changes: Object.fromEntries(changes) });
  }

  // The printer has changed its own settings
  _configChanged(by = 'printer') {
    this._traceSettings(by);
    this.emit('config-changed');
  }

  _reportError(err, job) {
    this._trace('error', { job, message: err.message });
    this.emit('render-error', err);
  }

  // What the printer tells about a command, or about ZPL that changes something
  _tell(told, job) {
    this._trace('command', { job, command: told.command, message: told.message });
    this.emit('command', told);
  }

  // What stops the printer, e.g. ['zplPaperOut']
  get heldBy() {
    return [...heldBy(this.configs), ...this.sensor.heldBy(this.queue.hasNext)];
  }

  // full is only there if it is true, labelsLeft unless the roll is endless, and presented while a label can be taken
  get status() {
    const { queue, isFull, sensor } = this;
    const { labelsLeft } = this.configs;
    return {
      waiting: queue.copies,
      heldBy: this.heldBy,
      ...(isFull && { full: true }),
      ...(isSet(labelsLeft) && { labelsLeft: Number(labelsLeft) }),
      ...(sensor.presented && { presented: sensor.presented }),
    };
  }

  get isFull() {
    const { maxWaitingLabels, maxPendingBytes } = this.configs;
    return this.queue.copies >= limitOf(maxWaitingLabels) || this.pendingBytes >= limitOf(maxPendingBytes);
  }

  // Of ZPL that is not printed yet
  get pendingBytes() {
    const sum = (list, bytesOf) => [...list].reduce((total, item) => total + bytesOf(item), 0);
    return this.queue.bytes + sum(this.tcpJobs, ({ bytes }) => bytes) + sum(this.inputs, ({ buffer }) => buffer.length);
  }

  // Resolves to null once listening, or to an error message if the port could not be opened
  async start() {
    if (this.server) return null;
    if (this.removed) return 'The printer was removed';
    const server = this._createServer();
    this.server = server;
    const error = await listen(server, this.configs);
    if (error) {
      if (this.server !== server) return error.message; // stopped meanwhile
      this.server = null;
      this.emit('server-error', error);
      return error.message;
    }
    this._started();
    return null;
  }

  _createServer() {
    const server = net.createServer((sock) => this._handleSocket(sock, server));
    return server;
  }

  _watch(server) {
    server.on('error', (err) => {
      if (this.server === server) this.server = null;
      this.emit('server-error', err);
    });
  }

  _started() {
    this._watch(this.server);
    this._trace('started');
    this.emit('started');
  }

  /**
   * Listen at another { host, port }, and change the settings to it. Resolves to { error, isOff }: error is null, or
   * why the new address does not work. Then nothing has changed: connections stay open, and what they have sent is
   * printed. Otherwise the printer is switched off and on, with what stop() discards.
   *
   * Another host at the same port can only be tried while nobody listens at the old address. If another program takes
   * it meanwhile, the printer is off, and isOff tells why.
   */
  async move({ host, port }) {
    const { server } = this;
    const before = { host: this.configs.host, port: this.configs.port };
    const next = this._createServer();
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
    this.emit('server-error', error);
    return { error: error.message, isOff: errorBefore?.message };
  }

  // Switches the printer off, with what it has received over TCP and not handled yet. Labels that wait stay.
  stop() {
    if (!this.server) return;
    this.server.close();
    this.server = null;
    // A printer that is off must not keep printing
    for (const sock of this.sockets) sock.destroy();
    this.stopTcpTimer?.();
    this.tcpJobs = [];
    this.inputs.clear();
    this._trace('stopped');
    this.emit('stopped');
  }

  // Stop for good: labels that are still rendering are dropped
  remove() {
    this.stop();
    this.removed = true;
    this.scenario?.cancel();
    this._cancelWaiting();
    this.finishFeeding?.();
  }

  /**
   * Handle one job. Replies go through onResponse right away, so that a status query
   * never waits for a label to render. Resolves once every label is printed or held, to how many were refused
   * because the printer is full. With simulateSpeed, it does not wait until they are printed.
   */
  receive(data, onResponse = () => {}) {
    const job = ++this.jobCount;
    const bytes = Buffer.byteLength(data);
    this._trace('received', { job, bytes, data: Buffer.from(data) });
    this._trace('job', { job, bytes });
    return this._receive(data, job, (response) => {
      this._trace('reply', { job, bytes: response.length, data: response, result: 'returned' });
      onResponse(response);
    });
  }

  async _receive(data, job, onResponse) {
    const { prefixes } = this.commands;
    let sent = data.toString('utf8');
    if (!prefixes.startsCommand(sent)) {
      const decoded = decodeBase64(sent);
      if (decoded && (decoded.includes(prefixes.current.CC) || decoded.includes(prefixes.current.CT))) sent = decoded;
    }
    const before = prefixes.description;
    const { zpl: text } = prefixes.normalize(sent);
    if (prefixes.description !== before) this._tell({ command: '^CC', message: prefixes.description }, job);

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
        labels.push(...this._addLabels(labelData.slice(0, end), job));
        labelData = labelData.slice(end);
      } else {
        if (part.startsWith('^')) hasQuery = true;
        response += this._runCommand(part, job);
      }
    }
    labels.push(...this._addLabels(labelData, job)); // what follows the last command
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

  /** A new roll of paper. null is an endless one, and no number the same as before. left: for one that was used. */
  refill(labels = this.configs.rollSize, left = labels) {
    Object.assign(this.configs, { rollSize: labels, labelsLeft: left });
    this._trace('roll', { labels, left });
    this._configChanged();
    this._continuePrinting();
  }

  /** Take the label that peels off, so that the next one can print. Returns why that is not possible, or null. */
  takeLabel(labelId) {
    const { presented } = this.sensor;
    const problem = this.sensor.take(labelId);
    if (problem) return problem;
    this._trace('label-taken', { id: presented });
    this._continuePrinting();
    return null;
  }

  /** The start signal of an applicator, for one label. Returns why it does not count, or null. */
  startPrint() {
    const problem = this.sensor.start(this.queue.hasNext);
    if (problem) return problem;
    this._trace('start-print');
    this._continuePrinting();
    return null;
  }

  /** Change faults at exact points from now on. See scenario.js for what it consists of, and for findProblem(). */
  runScenario(scenario) {
    this.scenario?.cancel();
    this._trace('scenario', { scenario });
    this.scenario = new Scenario(scenario, {
      clock: this.clock,
      change: (settings) => {
        Object.assign(this.configs, settings);
        const changes = Object.entries(settings).map(([key, value]) => `${key} = ${value}`);
        this.emit('command', { command: 'Scenario', message: changes.join(', ') });
        this._configChanged('scenario');
        this.update();
      },
    });
  }

  /** Cancel the steps that are left. What the others have changed stays. */
  cancelScenario() {
    if (this.scenario?.state !== 'running') return;
    this.scenario.cancel();
    this._trace('scenario-cancelled');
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
    this._traceSettings('user');
    this._handleTcpJobs();
    this._continuePrinting();
  }

  _continuePrinting() {
    this.printing ??= this._printWaiting();
    this._reportStatus();
  }

  get _isSlow() {
    return isTruthy(this.configs.simulateSpeed);
  }

  // Labels that are printed right away are not worth saving
  _announceWaiting() {
    const hasLabels = this.queue.jobs.length > 0;
    const isHeld = hasLabels && (this._isSlow || this.heldBy.length > 0);
    if (this.removed || !this.waitingChanged || !(isHeld || this.waitingSaved)) return;
    this.waitingChanged = false;
    this.waitingSaved = hasLabels;
    this.emit('waiting-changed');
  }

  _runCommand(command, job) {
    const wasPaused = this.configs.zplPrinterPaused;
    const result = this.commands.run(command, {
      waiting: this.queue.jobs.length,
      isFull: this.isFull,
      copiesLeft: this.queue.copiesLeft,
      isPresented: !!this.sensor.presented,
      odometer: this.odometer,
      storage: this.storage,
    });
    if (!result) {
      this._trace('command', { job, command: command.trim(), answered: false });
      return '';
    }
    if (command === '~JA') this._cancelWaiting();
    if (wasPaused !== this.configs.zplPrinterPaused) this._configChanged();
    this._tell({ command: command.trim(), ...result }, job);
    return result.response || '';
  }

  // Returns a promise per label, which resolves once it is printed, held or cancelled
  _addLabels(data, received) {
    const labels = []; // and images
    for (const { zpl: sent, error } of splitFormats(data)) {
      if (error) {
        this._reportError(new Error(error), received);
        continue;
      }
      const { zpl, graphics, prints, images, messages, errors } = this.storage.process(sent);
      for (const message of errors) this._reportError(new Error(message), received);
      for (const message of messages) this._tell(message, received);
      const { media, changes, warnings } = this.commands.media.read(zpl ?? '');
      const parts = partsOf(zpl, graphics);
      for (const image of images) labels.push(this._storeImage(image, parts, media, received));
      if (prints) {
        for (const warning of warnings) this._tell(warning, received);
        const { requested, ...quantity } = printQuantity(zpl);
        if (requested > MAX_COPIES) {
          const message = `Only ${MAX_COPIES} of ${requested} copies are printed`;
          this._tell({ command: '^PQ', message }, received);
        }
        const bytes = Buffer.byteLength(zpl);
        const problem = this._noRoomFor(quantity.copies, bytes);
        if (problem) {
          this._reportError(new Error(`A label is not printed, because the printer is full: ${problem}`), received);
          labels.push(REFUSED);
          continue;
        }
        const label = ++this.labelCount;
        const job = { media, ...quantity, bytes, printed: 0, queued: this.clock.now(), received, label };
        this._trace('queued', { job: received, label, copies: quantity.copies, bytes });
        labels.push(new Promise((settle) => (job.settle = settle)));
        if (this._isSlow) job.settle();
        job.ready = parts.then((ready) => {
          job.parts = ready;
          this.waitingChanged = true;
          this._announceWaiting();
        });
        this.queue.add(job);
      } else if (changes.length) {
        for (const change of changes) this._tell(change, received);
      } else if (zpl && !messages.length && !errors.length && !images.length && !ONLY_PREFIXES.test(zpl)) {
        this._tell({ command: shorten(zpl.trim()), message: 'Ignored, it prints nothing' }, received);
      }
    }
    return labels;
  }

  // Returns null if a label fits
  _noRoomFor(copies, bytes) {
    const maxLabels = limitOf(this.configs.maxWaitingLabels);
    const waiting = this.queue.copies;
    if (waiting + copies > maxLabels) return `${waiting} of at most ${maxLabels} labels wait, and it has ${copies}`;
    const maxBytes = limitOf(this.configs.maxPendingBytes);
    if (this.pendingBytes + bytes > maxBytes) return `it keeps at most ${maxBytes} bytes, and the label has ${bytes}`;
    return null;
  }

  // ^IS. parts is a promise, see partsOf(). Resolves once the image is rendered, also while a fault holds labels.
  async _storeImage(path, parts, forMedia, job) {
    const { media } = this.commands;
    const settings = media.imageSettingsFor(forMedia);
    const { error, key, ready } = this.storage.addImage(path, media.dotsFor(forMedia), async (name) => {
      const image = await this._render(imageSource((await parts).join('\n')), settings, 'png', job);
      return `~DG${name},${toGraphic(image)}`;
    });
    if (!error) this._tell({ command: '^IS', message: `Stored as ${key}` }, job);
    const problem = error ? new Error(error) : await ready;
    if (problem && !this.removed) this._reportError(problem, job);
  }

  async _render(zpl, settings, format, job) {
    const started = this.clock.now();
    const finish = (error) => this._trace('rendered', { job, ms: Math.round(this.clock.now() - started), error });
    try {
      const image = await this.render(zpl, settings, { format, labelaryUrl: this.labelaryUrl });
      finish();
      return image;
    } catch (err) {
      finish(err.message);
      throw err;
    }
  }

  _cancelWaiting() {
    for (const { settle } of this.queue.cancel()) settle();
    this.sensor.endStart(); // it was for a label that is gone
    this.waitingChanged = true;
    this._announceWaiting();
  }

  // One label at a time, so they keep their arrival order
  async _printWaiting() {
    await null; // let update() store the promise first
    const { queue } = this;
    while (queue.first && !this.heldBy.length) {
      const job = queue.begin();
      this.sensor.endStart();
      await job.ready;
      const zpl = advanceSerials(job.parts.join('\n'), Math.floor(job.printed / job.perSerial));
      const labelId = await this._printLabel(zpl, job).catch((err) => console.error('Print error:', err));
      if (this.removed) break;
      this.odometer.labels++;
      this.odometer.inches += labelSize(this.commands.media.settingsFor(job.media)).height;
      const isWanted = queue.finish();
      if (labelId) this._labelPrinted(labelId);
      this.waitingChanged = true;
      if (!isWanted) continue; // cancelled meanwhile
      if (job.printed === job.copies) {
        job.settle();
      } else if (job.pauseEvery && job.printed % job.pauseEvery === 0) {
        this.configs.zplPrinterPaused = true;
        this._configChanged();
      } else if (!this._isSlow) {
        await new Promise(setImmediate); // so that ~JA can stop many copies
      }
      this._announceWaiting();
    }
    this.printing = null;
    for (const { settle } of queue.jobs) settle(); // held
    this._announceWaiting();
    this._reportStatus();
  }

  // Before the next one starts
  _labelPrinted(labelId) {
    this.sensor.printed(labelId);
    if (isSet(this.configs.labelsLeft)) {
      this.configs.labelsLeft = Math.max(this.configs.labelsLeft - 1, 0);
      this._configChanged();
    }
    this.scenario?.printed();
    this._reportStatus();
  }

  // Resolves once a label is out of the printer that started at the given time
  _feed({ height }, speed, started) {
    const left = started + (height / speed) * 1000 - this.clock.now();
    if (!this._isSlow || this.removed || !(left > 0)) return null;
    return new Promise((resolve) => {
      const stopTimer = this.clock.after(left, resolve);
      this.finishFeeding = () => {
        stopTimer();
        resolve();
      };
    });
  }

  // Labels on their way to print are not reported, only those that are held
  _reportStatus() {
    if (this.removed) return;
    const { status } = this;
    if (!status.heldBy.length) status.waiting = 0;
    if (this.lastStatus === JSON.stringify(status)) return;
    this.lastStatus = JSON.stringify(status);
    this._trace('status', status);
    this.emit('status', status);
  }

  // Resolves to the ID of the label, or to nothing if it was not printed. job remembers what was rendered last,
  // because most copies are the same.
  async _printLabel(zpl, job) {
    const { media, sgd } = this.commands;
    const settings = media.settingsFor(job.media);
    const size = labelSize(settings);
    const speed = job.media.speed ?? sgd.get('media.speed'); // labels of an older version have none
    const label = { id: randomUUID(), queued: job.queued, started: this.clock.now() };
    const toRender = media.addPrintWidth(zpl, job.media);
    const draw = async (format) => {
      const { density, width, height, unit } = settings;
      const key = JSON.stringify([zpl, density, width, height, unit]);
      if (job.last?.key !== key) job.last = { key };
      job.last[format] ??= await this._render(toRender, settings, format, job.received);
      return job.last[format];
    };

    let image = null;
    if (this.display) {
      try {
        image = await draw('png');
      } catch (err) {
        if (!this.removed) this._reportError(err, job.received);
      }
    }
    await this._feed(size, speed, label.started);
    if (this.removed) return null;
    if (image || !this.display) this._tracePrinted(label, job, { zpl, image, ...size });
    if (image) this.emit('label', { ...label, zpl: withoutFonts(zpl), image, ...size });
    await this._saveLabel(zpl, image, settings, draw);
    return image || !this.display ? label.id : null;
  }

  _tracePrinted({ id, queued, started }, { received: job, label, printed }, printout) {
    const waited = Math.round(started - queued);
    const took = Math.round(this.clock.now() - started);
    this._trace('printed', { job, label, copy: printed + 1, id, waited, took, ...printout });
  }

  // image is null if it could not be rendered, or was not needed until now
  async _saveLabel(zpl, image, settings, draw) {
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
    this._configChanged();
    this.emit('saved', { fileName, folder });
  }

  _handleSocket(sock, server) {
    const client = `${sock.remoteAddress}:${sock.remotePort}`;
    const keepConnection = isTruthy(this.configs.keepTcpSocket);
    const input = { buffer: Buffer.alloc(0) };
    const connection = ++this.connectionCount;
    const reset = (reason, bytes) => {
      sock.resetAndDestroy();
      this._trace('dropped', { connection, bytes, reason });
    };
    let stopTimer = () => {};
    let counted = 0; // bytes since tcpDropAfter was set

    // hasMore: whether more follows, so that the connection must stay open
    const takeJob = (length = input.buffer.length, hasMore = false) => {
      // Take the data out now: more may arrive while this job is rendering
      const job = input.buffer.subarray(0, length);
      input.buffer = input.buffer.subarray(length);
      if (sock.destroyed && !input.buffer.length) this.inputs.delete(input);
      if (this.server !== server || !length) return;
      const keepOpen = keepConnection || hasMore || input.buffer.length > 0;
      const handle = () => this._handleJob(sock, job, keepOpen, connection);
      this.tcpJobs.push({ arrived: this.clock.now(), bytes: job.length, handle });
      this._handleTcpJobs();
    };
    const completeBytes = () => completeLength(input.buffer, this.commands.prefixes);
    const onSilence = () => {
      const length = completeBytes();
      // First, because the job can close the connection
      if (length < input.buffer.length) stopTimer = this.clock.after(UNFINISHED_MS - IDLE_MS, () => takeJob());
      takeJob(length);
    };

    this.sockets.add(sock);
    this.inputs.add(input);
    this._trace('connected', { connection });
    this.emit('connected', client);

    const resetFull = (maxBytes) => {
      stopTimer();
      reset('full', input.buffer.length);
      const message = `The connection from ${client} was reset, because the printer is full: it keeps at most ${maxBytes} bytes`;
      this._reportError(new Error(message));
      takeJob(completeBytes());
      input.buffer = Buffer.alloc(0);
      this.inputs.delete(input);
    };
    // Commands such as ~JA also come through when the printer is full, and first, because they can make room for the
    // rest. Returns what is left, or null if the connection was reset.
    const makeRoom = (data) => {
      const maxBytes = limitOf(this.configs.maxPendingBytes);
      const fits = (limit) => this.pendingBytes + data.length <= limit;
      if (fits(maxBytes)) return data;
      const received = Buffer.concat([input.buffer, data]);
      const length = controlLength(received, this.commands.prefixes);
      if (length === received.length && fits(maxBytes + CONTROL_BYTES)) return data;
      const missing = Math.max(length - input.buffer.length, 0);
      if (length > 0 && length < received.length) {
        if (missing && !add(data.subarray(0, missing))) return null;
        takeJob(length, true);
        data = data.subarray(missing);
        if (fits(maxBytes)) return data;
      }
      resetFull(maxBytes);
      return null;
    };
    // Returns false if this was where the connection drops
    const add = (data) => {
      const limit = Number(this.configs.tcpDropAfter);
      const room = limit > 0 ? Math.max(limit - counted, 0) : Infinity;
      counted = limit > 0 ? counted + data.length : 0;
      input.buffer = Buffer.concat([input.buffer, data.subarray(0, room)]);
      this.emit('received', { client, bytes: input.buffer.length });
      stopTimer();
      if (data.length < room) return true;
      // What came before the cut has reached the printer, so its complete labels are printed
      reset('tcpDropAfter', limit);
      this.emit('dropped', { client, bytes: limit });
      takeJob();
      return false;
    };

    sock.on('data', (data) => {
      this._trace('received', { connection, bytes: data.length, data });
      const accepted = makeRoom(data);
      if (accepted && add(accepted)) stopTimer = this.clock.after(IDLE_MS, onSilence);
    });
    sock.on('close', () => {
      this.sockets.delete(sock);
      if (!input.buffer.length) this.inputs.delete(input);
      this._trace('disconnected', { connection });
      this.emit('disconnected', client);
    });
    sock.on('error', (err) => console.error('Socket error:', err.message));
  }

  // In the order of arrival, also between connections. The delay is read each time, so that
  // changing it also counts for what is already waiting.
  _handleTcpJobs() {
    this.stopTcpTimer?.();
    while (this.tcpJobs.length) {
      const passed = this.clock.now() - this.tcpJobs[0].arrived;
      const left = Number(this.configs.tcpDelay) - passed;
      if (left > 0) {
        this.stopTcpTimer = this.clock.after(left, () => this._handleTcpJobs(), { keepAlive: false });
        return;
      }
      this.tcpJobs.shift().handle();
    }
  }

  async _handleJob(sock, data, keepConnection, connection) {
    let text = data.toString('utf8');
    const job = ++this.jobCount;
    this._trace('job', { job, connection, bytes: data.length });
    // The client can be gone by now
    const reply = (response, { end = false } = {}) => {
      const answer = Buffer.from(response);
      const details = { job, connection, bytes: answer.length };
      let result = 'sending';
      if (isTruthy(this.configs.tcpNoReply)) result = 'suppressed';
      else if (!sock.writable) result = 'not connected';
      this._trace('reply', { ...details, data: answer, result });
      if (result !== 'sending') return;
      const done = (err) => this._trace('reply-sent', { ...details, ...(err && { error: err.message }) });
      if (end) sock.end(answer, done);
      else sock.write(answer, done);
    };

    // Labels can also be sent as the body of an HTTP POST
    if (HTTP_POST.test(text)) {
      reply(httpResponse('200 OK', { success: true }), { end: true });
      text = text.replace(HTTP_POST, '');
    } else if (text.includes('Host:') && text.includes('Connection: keep-alive') && text.includes('HTTP')) {
      this.emit('rejected');
      const answer = { success: false, message: 'Ajax call could not be handled' };
      reply(httpResponse('500 Internal Server Error', answer), { end: true });
      return;
    }

    await this._receive(text, job, reply);
    if (!keepConnection) sock.end();
  }
}

module.exports = { VirtualPrinter };
