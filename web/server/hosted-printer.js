const { EventEmitter } = require('events');
const {
  LIMITS,
  Recorder,
  Timeline,
  VirtualPrinter,
  defaults,
  describeFaults,
  describeRefused,
  findProblem,
  parseSettings,
  parseWhole,
  unescapeZpl,
  withNewNames,
} = require('../../core');
const { HttpError, refuseInvalid } = require('./http-error');

const MAX_LABELS = 50;
const isSet = (value) => value !== null && value !== undefined;

// The server keeps these itself; clients must not overwrite them with stale copies
const SERVER_MANAGED = ['isOn', 'counter', 'rollSize', 'labelsLeft'];
const CONFIGURABLE = ['name', ...Object.keys(defaults).filter((key) => !SERVER_MANAGED.includes(key))];

// Tests would believe that a misspelled one counts
function findUnknown(names, known) {
  const unknown = names.find((name) => !known.includes(name));
  if (unknown === undefined) return null;
  const lettersOf = (name) => name.toLowerCase().replace(/[^a-z]/g, '');
  const meant = CONFIGURABLE.find((name) => lettersOf(name) === lettersOf(unknown));
  return `There is no setting ${JSON.stringify(unknown)}${meant ? `, only "${meant}"` : ''}`;
}

/**
 * A virtual printer with its settings and the labels it has printed.
 *
 * Events:
 * - message (name, data): something the web clients should hear about, see docs/api.md
 * - settings-changed: the settings must be saved
 * - configured (settings, before): somebody has changed these settings or the roll, and they are saved next. Not for an
 *   example
 * - files-changed: storedFiles must be saved
 * - waiting-changed (hasLabels): waitingLabels must be saved, or an empty list
 * - label: a label was printed
 * - removed
 */
class HostedPrinter extends EventEmitter {
  constructor(settings, { labelaryUrl, savePath, files, waiting, storeErrors = () => [] }) {
    super();
    this.setMaxListeners(0); // every request that waits for a label listens
    this.settings = settings;
    this.loaded = { ...settings }; // clients can put them back, also if a newer version allows less
    this.labels = []; // newest first
    this.renderErrors = []; // since the labels were last cleared, like the next one
    this.saveErrors = []; // of labels
    this.storeErrors = storeErrors; // returns why settings, stored files and waiting labels are not saved
    this.serverError = null; // why the printer could not be switched on, or was switched off
    this.heldPort = null; // of a new printer, see held-port.js
    this.lastChange = Promise.resolve(); // of the settings, see _inTurn()
    this.virtual = new VirtualPrinter(settings, { labelaryUrl, savePath, files, waiting });
    this.timeline = new Timeline(this.virtual);
    this.recorder = null; // the last one
    this._forwardEvents();
  }

  get id() {
    return this.settings.id;
  }

  get storedFiles() {
    return this.virtual.storedFiles;
  }

  get waitingLabels() {
    return this.virtual.waitingLabels;
  }

  get tcpStatus() {
    const { running } = this.virtual;
    const { host, port } = this.settings;
    return { running, host, port, ...(!running && this.serverError && { error: this.serverError }) };
  }

  // Whether the printer prints, or which faults hold its labels
  get printStatus() {
    const { waiting, heldBy, ...others } = this.virtual.status;
    return { waiting, heldBy, reason: describeFaults(heldBy), ...others };
  }

  /**
   * The same, with printing: whether a copy is being printed, which ~JA does not stop. saveErrors tells why
   * something was not saved, if there is any.
   */
  get currentStatus() {
    const { printStatus, virtual } = this;
    const saveErrors = [...this.storeErrors(), ...this.saveErrors];
    return { ...printStatus, printing: virtual.printing !== null, ...(saveErrors.length && { saveErrors }) };
  }

  start() {
    return this._inTurn(async () => {
      const error = await this.virtual.start(this.heldPort?.take());
      if (error) throw new HttpError(409, error);
      this._saveSettings({ isOn: true });
    });
  }

  stop() {
    return this._inTurn(() => {
      this.virtual.stop();
      this._saveSettings({ isOn: false });
    });
  }

  remove() {
    this.heldPort?.release();
    this.virtual.remove();
    this.emit('removed');
  }

  /**
   * Change settings. Those that a client may only read are ignored. Changes nothing if one is not valid, or if
   * the printer is on and cannot listen at its new address. A profile also changes the settings that it has, unless
   * they are given. onChange gets the changes and all settings before them.
   */
  configure(changes, onChange = (...change) => this.emit('configured', ...change)) {
    const given = withNewNames(changes ?? {});
    const known = Object.fromEntries(CONFIGURABLE.map((key) => [key, given[key]]));
    const read = () => {
      const all = [...CONFIGURABLE, ...Object.keys(this.settings)]; // an older version may have saved others
      this._refuse(400, findUnknown(Object.keys(given), all));
      return refuseInvalid(() => parseSettings(known, this.settings, { accepted: this.loaded }));
    };
    return this._change(read, onChange);
  }

  /** Put back settings that the printer has had. */
  restore(settings) {
    return this._change(() => settings);
  }

  /** What ZPL has set for later labels, and a way back to it. */
  get zplSettings() {
    return this.virtual.zplSettings;
  }

  /** Without settings, nothing is set, as at the start. */
  restoreZplSettings(settings) {
    this.virtual.restoreZplSettings(settings);
  }

  /** A new roll of paper. null is an endless one, and undefined one of the same size as before. left: if it was used. */
  refill(labels, left) {
    if (labels === undefined) labels = this.settings.rollSize;
    const size = !isSet(labels) ? null : refuseInvalid(() => parseWhole('labels', labels, LIMITS.rollSize));
    if (size === null) this._refuse(400, isSet(left) && 'left needs a roll: send how many labels it has, too');
    const isUsed = left !== undefined && size !== null;
    const roll = { rollSize: size, labelsLeft: isUsed ? refuseInvalid(() => parseWhole('left', left, size)) : size };
    this.emit('configured', roll, this.settings);
    this.setRoll(roll);
  }

  /** The same for an example, with a roll that is valid. */
  setRoll({ rollSize = null, labelsLeft = null }) {
    this.virtual.refill(rollSize, labelsLeft);
  }

  /** Take the label that peels off. With an ID, only this one. */
  takeLabel(labelId) {
    this._refuse(409, this.virtual.takeLabel(labelId));
  }

  /** The start signal of an applicator, for one label. */
  startPrint() {
    this._refuse(409, this.virtual.startPrint());
  }

  /** Change faults at exact points of the next labels, see core/scenario.js. It starts from the first step. */
  runScenario(scenario) {
    this._refuse(400, findProblem(scenario));
    this.virtual.runScenario(scenario);
  }

  /** { state, steps } of the last scenario, or null. */
  get scenario() {
    return this.virtual.scenario?.summary ?? null;
  }

  cancelScenario() {
    this.virtual.cancelScenario();
  }

  /** What happened, oldest first. after: only events with a higher seq. */
  diagnostics(after) {
    const { timeline, recorder } = this;
    return {
      printerId: this.id,
      started: timeline.started,
      data: timeline.keepsData,
      recording: recorder?.summary ?? null,
      events: timeline.after(after),
    };
  }

  /** Record what the printer receives and does, see core/recording.js. This replaces an earlier recording. */
  startRecording({ redacted }) {
    const isBusy = this.scenario?.state === 'running';
    this._refuse(409, isBusy && 'A fault scenario is running. Start the recording first, and then the scenario');
    this.recorder?.stop();
    this.recorder = new Recorder(this.virtual, { redacted });
  }

  get recording() {
    this._refuse(404, !this.recorder && 'There is no recording');
    return this.recorder.recording;
  }

  removeRecording() {
    this.recorder?.stop();
    this.recorder = null;
  }

  /**
   * Print ZPL, as text or a Buffer. Resolves to the printer's reply once every label is printed or held, or at once with simulateSpeed.
   * escapes: whether \n, \r, \t and \b are control characters, as in source code
   */
  async print(zpl, { escapes = false } = {}) {
    let response = '';
    const refused = await this.virtual.receive(escapes ? unescapeZpl(zpl.toString()) : zpl, (reply) => {
      response = reply.toString();
    });
    if (refused) {
      throw new HttpError(507, describeRefused(refused), { refused, response, ...this.printStatus });
    }
    return response;
  }

  /** Find mistakes in ZPL, a text or a Buffer, without printing it. Positions are those in the given text. escapes: see print() */
  inspect(zpl, { escapes = false } = {}) {
    // Like unescapeZpl(), but of the same length
    return this.virtual.inspect(escapes ? zpl.toString().replace(/\\[ntrb]/g, '\r\r') : zpl);
  }

  get files() {
    return this.virtual.files;
  }

  /** Draw fields without printing them, see VirtualPrinter. */
  draw(zpls, size) {
    return this.virtual.draw(zpls, size);
  }

  /** Write the coordinates that each ^FT leaves out, see VirtualPrinter. */
  place(zpl, size) {
    return this.virtual.place(zpl, size);
  }

  /** text: part of a text on the label. barcode: the exact data of a barcode on it. */
  findLabels({ text, barcode }) {
    return this.labels.filter(
      (label) =>
        (text === undefined || label.fields.some((f) => f.type === 'text' && f.data.includes(text))) &&
        (barcode === undefined || label.fields.some((f) => f.type !== 'text' && f.data === barcode))
    );
  }

  /** The label with this ID, or the newest one for "latest". */
  getLabel(labelId) {
    const label = labelId === 'latest' ? this.labels[0] : this.labels.find(({ id }) => id === labelId);
    if (!label) throw new HttpError(404, 'Label not found');
    return label;
  }

  removeLabel(labelId) {
    const { id } = this.getLabel(labelId);
    this.labels = this.labels.filter((label) => label.id !== id);
    this._message('label-removed', { labelId: id });
  }

  clearLabels() {
    const removed = this.labels.length;
    this.labels = [];
    this.renderErrors = [];
    this.saveErrors = [];
    this._message('labels-cleared');
    return removed;
  }

  _refuse(status, problem) {
    if (problem) throw new HttpError(status, problem);
  }

  // One after the other, because opening a port takes time
  _inTurn(change) {
    const result = this.lastChange.then(change);
    this.lastChange = result.catch(() => {});
    return result;
  }

  async _change(read, onChange) {
    await this._inTurn(async () => {
      const before = { ...this.settings };
      const settings = read();
      const { host, port } = { ...before, ...settings };
      if (host !== before.host || port !== before.port) {
        this.heldPort?.release();
        if (this.virtual.running) await this._move({ host, port });
      }
      onChange?.(settings, before);
      this._saveSettings(settings);
    });
    this.virtual.update();
    this._announceSettings();
  }

  // Listen at another address, or still at the old one if that fails
  async _move(address) {
    const { error, isOff } = await this.virtual.move(address);
    if (!error) return;
    if (!isOff) throw new HttpError(409, error);
    this._saveSettings({ isOn: false });
    throw new HttpError(409, `${error}. The printer is off, because its old address failed too: ${isOff}`);
  }

  _saveSettings(changes) {
    Object.assign(this.settings, changes);
    this.emit('settings-changed');
  }

  _message(name, data) {
    this.emit('message', name, { printerId: this.id, ...data });
  }

  _announceSettings() {
    this._message('config-updated', { configs: this.settings });
  }

  _notify(text, type) {
    this._message('notification', { text, type, timestamp: Date.now() });
  }

  _addLabel({ id, zpl, fields, image, width, height, queued, started, finished }) {
    const label = {
      id,
      image: `data:image/png;base64,${image.toString('base64')}`,
      zpl,
      fields,
      timestamp: new Date(finished).toISOString(),
      queuedAt: new Date(queued).toISOString(),
      startedAt: new Date(started).toISOString(),
      width,
      height,
      printerId: this.id,
    };
    this.labels = [label, ...this.labels].slice(0, MAX_LABELS);
    this._message('label', label);
    this.emit('label');
  }

  _forwardEvents() {
    const { settings, virtual } = this;
    virtual.on('started', () => {
      this.serverError = null;
      this._notify(`Printer "${settings.name}" started on ${settings.host}:${settings.port}`, 'success');
      this._message('tcp-status', this.tcpStatus);
    });
    virtual.on('stopped', () => {
      this.serverError = null;
      this._notify(`Printer "${settings.name}" stopped`, 'info');
      this._message('tcp-status', this.tcpStatus);
    });
    virtual.on('server-error', (err) => {
      console.error(`Server error on "${settings.name}":`, err.message);
      this.serverError = err.message;
      this._notify(`Server error on "${settings.name}": ${err.message}`, 'error');
      this._message('tcp-status', { ...this.tcpStatus, error: err.message });
    });
    virtual.on('connected', (client) => console.log(`Connected to "${settings.name}": ${client}`));
    virtual.on('dropped', ({ client, bytes }) => {
      this._notify(`Connection from ${client} dropped after ${bytes} bytes`, 'warning');
    });
    virtual.on('command', ({ command, message, type = 'info' }) => {
      if (message) this._notify(`${command}: ${message}`, type);
    });
    virtual.on('label', (label) => {
      this._addLabel(label);
    });
    virtual.on('render-error', (err) => {
      console.error('Render error:', err.message);
      this.renderErrors = [err.message, ...this.renderErrors].slice(0, MAX_LABELS);
      this._notify(`Render error: ${err.message}`, 'error');
    });
    virtual.on('status', () => this._message('print-status', this.printStatus));
    virtual.on('saved', ({ fileName }) => this._notify(`Label ${fileName} saved`, 'success'));
    virtual.on('save-error', (err) => {
      console.error('Save error:', err.message);
      this.saveErrors = [err.message, ...this.saveErrors].slice(0, MAX_LABELS);
      this._notify(`Save error: ${err.message}`, 'error');
    });
    virtual.on('files-changed', () => this.emit('files-changed'));
    virtual.on('waiting-changed', (hasLabels) => this.emit('waiting-changed', hasLabels));
    virtual.on('trace', ({ type, by, changes }) => {
      if (type === 'settings' && by === 'scenario') this.emit('configured', changes, this.settings);
    });
    // The printer paused or resumed itself, or saved a label and counted it
    virtual.on('config-changed', () => {
      this.emit('settings-changed');
      this._announceSettings();
    });
  }
}

module.exports = { HostedPrinter, MAX_LABELS };
