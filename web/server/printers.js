const { newPrinter } = require('../../core');
const { ExampleSettings } = require('./example-settings');
const { HostedPrinter } = require('./hosted-printer');
const { HttpError } = require('./http-error');

/**
 * Every printer of the server. store keeps their settings, stored files and waiting labels, and
 * broadcast(name, data) sends a message to all web clients.
 */
class Printers {
  constructor({ store, broadcast, labelaryUrl }) {
    this.store = store;
    this.broadcast = broadcast;
    this.labelaryUrl = labelaryUrl;
    this.list = [];
    this.examples = new ExampleSettings();
    for (const settings of store.load()) this._host(settings);
  }

  get first() {
    return this.list[0];
  }

  get(printerId) {
    const printer = this.list.find(({ id }) => id === printerId);
    if (!printer) throw new HttpError(404, 'Printer not found');
    return printer;
  }

  add(name) {
    const printer = this._host(newPrinter(this._settings(), { ...this.store.defaults, name }));
    this._listChanged();
    return printer;
  }

  remove(printerId) {
    const printer = this.get(printerId);
    if (this.list.length === 1) throw new HttpError(400, 'Cannot remove the last printer');
    this.list = this.list.filter((other) => other !== printer);
    printer.remove();
    this.examples.forget(printer);
    this.store.files.remove(printerId);
    this.store.waiting.remove(printerId);
    this._listChanged();
  }

  /** Start the printers that were on when the server was stopped, and print what no fault holds any more. */
  startAll() {
    for (const { settings, virtual } of this.list) {
      if (settings.isOn) virtual.start();
      virtual.update();
    }
  }

  /** The state without labels. */
  summary() {
    return {
      printers: this._settings(),
      activePrinterId: this.first.id,
      tcpStatuses: this._byId((printer) => printer.tcpStatus),
      printStatuses: this._byId((printer) => printer.printStatus),
    };
  }

  /** The state that a web client starts with. */
  snapshot() {
    return { ...this.summary(), labelHistories: this._byId((printer) => printer.labels) };
  }

  _host(settings) {
    const { files, waiting, defaults } = this.store;
    const printer = new HostedPrinter(settings, {
      labelaryUrl: this.labelaryUrl,
      savePath: defaults.path,
      files: files.load(settings.id),
      waiting: waiting.load(settings.id),
    });
    printer.on('message', this.broadcast);
    printer.on('settings-changed', () => this._save());
    printer.on('files-changed', () => files.save(settings.id, () => printer.storedFiles));
    printer.on('waiting-changed', () => waiting.save(settings.id, () => printer.waitingLabels));
    this.list.push(printer);
    return printer;
  }

  _settings() {
    return this.list.map(({ settings }) => settings);
  }

  _byId(read) {
    return Object.fromEntries(this.list.map((printer) => [printer.id, read(printer)]));
  }

  _save() {
    this.store.save(this.list.map((printer) => this.examples.before(printer)));
  }

  _listChanged() {
    this._save();
    this.broadcast('printers-updated', { printers: this._settings() });
  }
}

module.exports = { Printers };
