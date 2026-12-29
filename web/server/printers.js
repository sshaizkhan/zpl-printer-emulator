const net = require('net');
const { newPrinter, parseSettings } = require('../../core');
const { ExampleSettings } = require('./example-settings');
const { HostedPrinter } = require('./hosted-printer');
const { HttpError, refuseInvalid } = require('./http-error');

const MAX_BUSY_PORTS = 1000;

/** Whether no program listens at this port. Other problems are told when the printer is started. */
function isFree({ host, port }) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.on('error', ({ code }) => resolve(code !== 'EADDRINUSE' && code !== 'EACCES')); // Windows reserves some
    server.on('listening', () => {
      server.on('close', () => resolve(true));
      server.close();
    });
    server.listen(Number(port), host);
  });
}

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

  /** Add a printer on the first port from 9100 that is free, also of other programs. */
  async add(requested) {
    const { name } = refuseInvalid(() => parseSettings({ name: requested ?? undefined }));
    const busyPorts = [];
    let freePort = null;
    for (;;) {
      // Others can be added while a port is tried, so this is worked out again each time
      const settings = newPrinter(this._settings(), { ...this.store.defaults, name }, busyPorts);
      const { port } = settings;
      if (port === freePort) {
        const printer = this._host(settings);
        this._listChanged();
        return printer;
      }
      if (busyPorts.length === MAX_BUSY_PORTS) throw new HttpError(409, 'No port is free for another printer');
      if (await isFree(settings)) freePort = port;
      else busyPorts.push(Number(port));
    }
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
    if (!this.store.exists()) this._save(); // the variables of a container only count at the first start
    for (const { settings, virtual } of this.list) {
      if (settings.isOn) virtual.start();
      virtual.update();
    }
  }

  /** Resolves once every printer has stopped, and what the next start needs is saved. */
  async finish() {
    await Promise.all(this.list.map(({ virtual }) => virtual.finish()));
    await this.store.finish();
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
    printer.on('configured', (...change) => this.examples.keep(printer, ...change));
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
    const { store, list } = this;
    store.save(list.map((printer) => this.examples.before(printer)));
    for (const printer of list) printer.settingsError = store.saveError;
    if (store.saveError) {
      this.broadcast('notification', { text: store.saveError, type: 'error', timestamp: Date.now() });
    }
  }

  _listChanged() {
    this._save();
    this.broadcast('printers-updated', { printers: this._settings() });
  }
}

module.exports = { Printers };
