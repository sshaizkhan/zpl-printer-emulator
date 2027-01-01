const { EventEmitter } = require('events');
const { Capacity } = require('./capacity');
const { check, inspect } = require('./check');
const { realClock } = require('./clock');
const { ZplCommands } = require('./commands');
const { CopyPrinter } = require('./copy-printer');
const { Dispatcher } = require('./dispatcher');
const { completePlaces, drawPiece } = require('./pieces');
const { PrintEngine } = require('./print-engine');
const { render: renderHere } = require('./render');
const { Scenario } = require('./scenario');
const { Storage } = require('./storage');
const { TcpServer } = require('./tcp-server');
const { pickSettings } = require('./trace');

// A job of the engine as it is kept over a restart
const toWaiting = ({ parts, media, copies, pauseEvery, perSerial, printed }) => ({
  parts,
  media,
  copies,
  pauseEvery,
  perSerial,
  printed,
});

// The same with what only counts for a printer that goes on at once
const toStarted = (job) => ({
  ...toWaiting(job),
  label: job.label,
  isStarted: !!job.isStarted,
  isRendered: !!job.last?.png,
});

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
 * - waiting      labels that it prints first: waitingLabels of an earlier printer. Call update() to start.
 * - memory       what else an earlier printer remembered. With its memory and waiting, which snapshot has, it goes on
 *                exactly where that one was, also in the middle of a copy. Await prepare(), and call resume() to start.
 *
 * Its parts are in files of their own: tcp-server.js receives data, dispatcher.js reads it, print-engine.js decides when
 * each copy is printed, and copy-printer.js prints it. They tell what happens through this.events. docs/architecture.md
 * shows how they work together.
 *
 * Events:
 * - started, stopped, server-error (Error)
 * - connected (client), disconnected (client), received ({ client, bytes }), rejected
 * - dropped ({ client, bytes }) when tcpDropAfter resets a connection
 * - command ({ command, message, response })
 *   Also for files that are stored or deleted, and for ZPL that prints nothing: only
 *   ^XA...^XZ with something to print is a label
 * - label ({ id, zpl, fields, image, width, height, density, queued, started, finished }) when a copy is printed
 *   queued, started and finished are times in milliseconds, all of the same clock. A label that waited over a restart was queued then.
 *   zpl also contains the stored formats and graphics that the label recalls, but no fonts, and has the usual
 *   prefixes. fields are its texts and barcodes, see fields.js
 * - render-error (Error) for a label that is not printed, or one that is printed without a barcode
 * - status ({ waiting, heldBy, full, labelsLeft, presented }) when printing stops or resumes, and for each label held
 * - saved ({ fileName, folder }), save-error (Error)
 * - config-changed
 * - files-changed: save storedFiles to give them to the printer after a restart
 * - waiting-changed (hasLabels): the same for waitingLabels. Not for labels that are printed right away, except after
 *   finish(). Without hasLabels, save an empty list, because no event follows for those that come and are printed next.
 * - trace: everything in detail, see trace.js
 */
class VirtualPrinter extends EventEmitter {
  constructor(
    configs,
    { display = true, labelaryUrl, render = renderHere, savePath, files, clock, memory, waiting = [] } = {}
  ) {
    super();
    this.configs = configs;
    this.clock = clock ?? realClock;
    this.commands = new ZplCommands(configs);
    this.storage = new Storage(files, () => this.removed || this.emit('files-changed'));
    this.scenario = null; // the last one, see runScenario()
    this.jobCount = 0; // since the start, for the numbers in trace events
    this.tracedSettings = pickSettings(configs);
    this.removed = false;

    // How the parts of the printer tell what happens
    this.events = {
      emit: (name, data) => this.emit(name, data),
      trace: (type, details) => this._trace(type, details),
      tell: (told, job) => this._tell(told, job),
      error: (err, job, copy) => this._reportError(err, job, copy),
      configChanged: () => this._configChanged(),
    };
    const { commands, events, storage } = this;
    const shared = { configs, clock: this.clock, commands, events };
    this.capacity = new Capacity(configs, {
      countCopies: () => this.engine.queue.copies,
      countBytes: () => this.engine.queue.bytes + this.tcp.intake.countedBytes,
      countControlBytes: () => this.tcp.intake.countedCommandBytes,
    });
    const { capacity } = this;
    const restore = (label) => ({
      ...label,
      bytes: Buffer.byteLength(label.parts.at(-1)),
      queued: this.clock.now(),
      ready: Promise.resolve(),
      settle: () => {},
    });
    const jobs = waiting.map(restore);
    const active = memory?.active;
    this.copies = new CopyPrinter({ ...shared, display, labelaryUrl, render, savePath });
    this.engine = new PrintEngine({
      ...shared,
      copies: this.copies,
      capacity,
      getMode: () => commands.sgd.get('media.printmode'),
      onPrinted: () => this.scenario?.printed(),
      jobs,
      active: active ? (active.cancelled ? restore(active.cancelled) : jobs[0]) : null,
    });
    this.dispatcher = new Dispatcher({ ...shared, storage, engine: this.engine, copies: this.copies, capacity });
    this.tcp = new TcpServer({
      ...shared,
      capacity,
      prefixes: commands.prefixes,
      nextJob: () => ++this.jobCount,
      receive: (...job) => this.dispatcher.receive(...job),
    });
    this.firstZplSettings = this.zplSettings;
    this._remember(memory);
  }

  get running() {
    return this.tcp.running;
  }

  /** The TCP server of Node.js, or null while the printer is off. */
  get server() {
    return this.tcp.server;
  }

  /** A promise while labels are being printed, or null. */
  get printing() {
    return this.engine.printing;
  }

  // Formats, graphics and images that a printer keeps when it is switched off
  get storedFiles() {
    return this.storage.kept;
  }

  // Labels to print after a restart: { parts, media, copies, pauseEvery, perSerial, printed }. The last of the parts
  // is the label, and those before it are the graphics and fonts that it recalls.
  get waitingLabels() {
    return this.engine.queue.jobs.filter(({ parts }) => parts).map(toWaiting);
  }

  /**
   * Everything that another printer needs to go on where this one is: memory and waiting, see the options, and
   * connections, those that are open: { connection, counted, isKept }, see Connection.
   */
  get snapshot() {
    const waiting = this.engine.queue.jobs.filter(({ parts }) => parts).map(toStarted);
    return { memory: this.memory, waiting, connections: this.tcp.openConnections };
  }

  /** What a printer forgets when it is switched off: what ZPL has set, and how much it has printed. */
  get memory() {
    const { media, prefixes, sgd } = this.commands;
    const { printWidth, length, lengthForAll, typeBefore, paper, defaults, saved } = media;
    const { queue, sensor } = this.engine;
    const { active, first } = queue;
    return {
      media: { printWidth, length, lengthForAll, typeBefore, paper, defaults, saved },
      prefixes: { current: prefixes.current, saved: prefixes.saved },
      sgd: { ...sgd.values },
      odometer: { ...this.copies.odometer },
      lastLabel: sensor.lastLabel,
      hasStartSignal: sensor.started,
      labelCount: this.dispatcher.labelCount,
      lastStatus: this.engine.lastStatus,
      // The copy that is being printed. ~JA has cancelled its job if it is not the first one any more.
      active: active?.parts
        ? { ...this.copies.progress, ...(active !== first && { cancelled: toStarted(active) }) }
        : null,
    };
  }

  /** What ZPL has set for the labels and commands after it. */
  get zplSettings() {
    const { media, prefixes, sgd } = this.memory;
    return { media, prefixes, sgd };
  }

  /** Go back to earlier zplSettings, or else to those at the start. */
  restoreZplSettings(settings = this.firstZplSettings) {
    if (JSON.stringify(settings) === JSON.stringify(this.zplSettings)) return;
    for (const [name, values] of Object.entries(settings)) {
      Object.assign(name === 'sgd' ? this.commands.sgd.values : this.commands[name], values);
    }
    this._trace('zpl-settings', { settings });
  }

  _remember({ media, prefixes, sgd, odometer, lastLabel, hasStartSignal, labelCount, lastStatus, active } = {}) {
    Object.assign(this.commands.media, media);
    Object.assign(this.commands.prefixes, prefixes);
    Object.assign(this.commands.sgd.values, sgd);
    Object.assign(this.copies.odometer, odometer);
    Object.assign(this.engine.sensor, { lastLabel: lastLabel ?? null, started: !!hasStartSignal });
    this.dispatcher.labelCount = labelCount ?? 0;
    this.engine.lastStatus = lastStatus ?? this.engine.lastStatus;
    this.copies.resumed = active ?? null;
  }

  /** Render what the earlier printer had rendered for the labels that it had started, so that it is not done later. */
  async prepare() {
    const { active, jobs } = this.engine.queue;
    const { size } = this.copies.resumed ?? {};
    for (const job of new Set(active ? [active, ...jobs] : jobs)) {
      if (job.isRendered) await this.copies.prepare(job, job === active ? size : undefined);
    }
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

  /** Go on where the earlier printer was, see the options. */
  resume() {
    this.engine.resume();
  }

  // copy: { label, copy } if it was one of a label
  _reportError(err, job, copy) {
    this._trace('error', { job, ...copy, message: err.message });
    this.emit('render-error', err);
  }

  // What the printer tells about a command, or about ZPL that changes something
  _tell(told, job) {
    this._trace('command', { job, command: told.command, message: told.message });
    this.emit('command', told);
  }

  /** What stops the printer, e.g. ['zplPaperOut']. */
  get heldBy() {
    return this.engine.heldBy;
  }

  /** { waiting, heldBy, full, labelsLeft, presented }, see PrintEngine. */
  get status() {
    return this.engine.status;
  }

  /** Of ZPL that is not printed yet. */
  get pendingBytes() {
    return this.engine.queue.bytes + this.tcp.intake.bytes;
  }

  /**
   * Resolves to null once listening, or to an error message if the port could not be opened. held: a server of net with
   * allowHalfOpen that listens at the address already
   */
  async start(held) {
    return this.removed ? 'The printer was removed' : this.tcp.start(held);
  }

  /**
   * Listen at another { host, port }, and change the settings to it. Resolves to { error, isOff }: error is null, or
   * why the new address does not work. Then nothing has changed: connections stay open, and what they have sent is
   * printed. Otherwise the printer is switched off and on, with what stop() discards.
   *
   * Another host at the same port can only be tried while nobody listens at the old address. If another program takes
   * it meanwhile, the printer is off, and isOff tells why.
   */
  move(address) {
    return this.tcp.move(address);
  }

  /** Switch the printer off, with what it has received over TCP and not handled yet. Labels that wait stay. */
  stop() {
    this.tcp.stop();
  }

  /**
   * Stop before the program ends. Complete labels that have just arrived are still taken. Resolves once the copy that is
   * being printed is out. Save waitingLabels then, which has the others also if no fault holds them.
   */
  async finish() {
    this.engine.end();
    this.stopReceiving();
    await this.engine.finish();
  }

  /** Switch the printer off, but take the complete labels that have just arrived. */
  stopReceiving() {
    this.tcp.flush();
    this.stop();
  }

  /** Stop for good: labels that are still rendering are dropped. */
  remove() {
    this.stop();
    this.removed = true;
    this.scenario?.cancel();
    this.engine.remove();
    this.copies.remove();
  }

  /**
   * Handle one job: text, or a Buffer, which can have binary images. Replies go through onResponse right away, so that a status query
   * never waits for a label to render. Resolves once every label is printed or held, to how many were refused
   * because the printer is full. With simulateSpeed, it does not wait until they are printed.
   */
  receive(zpl, onResponse = () => {}) {
    const job = ++this.jobCount;
    const data = Buffer.from(zpl);
    const bytes = data.length;
    this._trace('received', { job, bytes, data });
    this._trace('job', { job, bytes });
    return this.dispatcher.receive(data, job, (response) => {
      this._trace('reply', { job, bytes: response.length, data: response, result: 'returned' });
      onResponse(response);
    });
  }

  /** Find mistakes in ZPL without printing it, see check(). It can recall what the printer has stored. */
  check(zpl, options) {
    return check(zpl, this._copyForCheck(options));
  }

  /** The same with stable IDs, totals and what was not checked, see inspect() in check/index.js. */
  inspect(zpl, options) {
    return inspect(zpl, this._copyForCheck(options));
  }

  _copyForCheck({ isAlone = false, drawn, withOverlaps } = {}) {
    const { media, prefixes } = this.commands;
    const { configs, storage } = this;
    return {
      isAlone,
      drawn,
      withOverlaps,
      configs,
      storage: storage.clone(),
      media: media.clone(),
      prefixes: prefixes.clone(),
    };
  }

  /** A new roll of paper. null is an endless one, and no number the same as before. left: for one that was used. */
  refill(labels = this.configs.rollSize, left = labels) {
    this.engine.refill(labels, left);
  }

  /** Take the label that peels off, so that the next one can print. Returns why that is not possible, or null. */
  takeLabel(labelId) {
    return this.engine.take(labelId);
  }

  /** The start signal of an applicator, for one label. Returns why it does not count, or null. */
  startPrint() {
    return this.engine.start();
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

  /** Write the coordinates that each ^FT of a label leaves out, because its field goes on after the last one. */
  place(zpl, { width, height }) {
    return completePlaces(zpl, { storage: this.storage, density: this.configs.density, width, height });
  }

  // Call after changing configs: handles delayed data that is now due, and prints the waiting
  // labels if nothing holds them any more
  update() {
    this._traceSettings('user');
    this.tcp.intake.update();
    this.engine.run();
  }
}

module.exports = { VirtualPrinter };
