/** Reads what a printer has received, and gives each part of it to whom it is for: commands, stored files and labels. */
const { MAX_COPIES, printQuantity } = require('./copies');
const { isUnfinished, splitFormats } = require('./formats');
const { imageSource, toGraphic } = require('./images');
const { partsOf } = require('./storage');

const ONLY_PREFIXES = /^(?=.*C[CDT])(?:\s|\^X[AZ]|[\^~]C(?:C\^|T~|D,))*$/is; // told when they change
const REFUSED = 'refused';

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

const shorten = (zpl) => (zpl.length > 40 ? `${zpl.slice(0, 40)}...` : zpl);

/** engine, copies and capacity are those of the files with these names. events: see printer.js */
class Dispatcher {
  constructor({ configs, clock, commands, storage, engine, copies, capacity, events }) {
    Object.assign(this, { configs, clock, commands, storage, engine, copies, capacity, events });
    this.labelCount = 0; // since the start, for the numbers in trace events
  }

  /** Handle the job with this number. See receive() of VirtualPrinter. */
  async receive(data, job, onResponse) {
    const { prefixes } = this.commands;
    let sent = data.toString('utf8');
    if (!prefixes.startsCommand(sent)) {
      const decoded = decodeBase64(sent);
      if (decoded && (decoded.includes(prefixes.current.CC) || decoded.includes(prefixes.current.CT))) sent = decoded;
    }
    const before = prefixes.description;
    const { zpl: text } = prefixes.normalize(sent);
    if (prefixes.description !== before) this.events.tell({ command: '^CC', message: prefixes.description }, job);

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

    this.engine.run();
    const results = await Promise.all(labels);
    return results.filter((result) => result === REFUSED).length;
  }

  _runCommand(command, job) {
    const { configs, engine, events } = this;
    const wasPaused = configs.zplPrinterPaused;
    const result = this.commands.run(command, {
      waiting: engine.queue.jobs.length,
      isFull: this.capacity.isFull,
      copiesLeft: engine.queue.copiesLeft,
      isPresented: !!engine.sensor.presented,
      odometer: this.copies.odometer,
      storage: this.storage,
    });
    if (!result) {
      events.trace('command', { job, command: command.trim(), answered: false });
      return '';
    }
    if (command === '~JA') engine.cancel();
    if (wasPaused !== configs.zplPrinterPaused) events.configChanged();
    events.tell({ command: command.trim(), ...result }, job);
    return result.response || '';
  }

  // Returns REFUSED or a promise per label, which resolves once it is printed, held or cancelled
  _addLabels(data, received) {
    const { events } = this;
    const labels = []; // and images
    for (const { zpl: sent, error } of splitFormats(data)) {
      if (error) {
        events.error(new Error(error), received);
        continue;
      }
      const { zpl, graphics, prints, images, messages, errors } = this.storage.process(sent);
      for (const message of errors) events.error(new Error(message), received);
      for (const message of messages) events.tell(message, received);
      const problem = prints ? this._findProblem(zpl) : null;
      // What a refused label sets must not count for the others
      const settings = problem ? this.commands.media.clone() : this.commands.media;
      const { media, changes, warnings } = settings.read(zpl ?? '');
      const parts = partsOf(zpl, graphics);
      for (const image of images) labels.push(this._storeImage(image, parts, media, received));
      if (problem) {
        events.error(new Error(`A label is not printed, because the printer is full: ${problem}`), received);
        labels.push(REFUSED);
      } else if (prints) {
        for (const warning of warnings) events.tell(warning, received);
        labels.push(this._addLabel(zpl, parts, media, received));
      } else if (changes.length) {
        for (const change of changes) events.tell(change, received);
      } else if (zpl && !messages.length && !errors.length && !images.length && !ONLY_PREFIXES.test(zpl)) {
        events.tell({ command: shorten(zpl.trim()), message: 'Ignored, it prints nothing' }, received);
      }
    }
    return labels;
  }

  // Why the printer is too full for a label, or null
  _findProblem(zpl) {
    return this.capacity.findProblem(printQuantity(zpl).copies, Buffer.byteLength(zpl));
  }

  _addLabel(zpl, parts, media, received) {
    const { events } = this;
    const { requested, ...quantity } = printQuantity(zpl);
    if (requested > MAX_COPIES) {
      events.tell({ command: '^PQ', message: `Only ${MAX_COPIES} of ${requested} copies are printed` }, received);
    }
    const bytes = Buffer.byteLength(zpl);
    const label = ++this.labelCount;
    events.trace('queued', { job: received, label, copies: quantity.copies, bytes });
    const job = { media, ...quantity, bytes, printed: 0, queued: this.clock.now(), received, label };
    return this.engine.add(job, parts);
  }

  // ^IS. parts is a promise, see partsOf(). Resolves once the image is rendered, also while a fault holds labels.
  async _storeImage(path, parts, forMedia, job) {
    const { copies, events } = this;
    const { media } = this.commands;
    const settings = media.imageSettingsFor(forMedia);
    const { error, key, ready } = this.storage.addImage(path, media.dotsFor(forMedia), async (name) => {
      const image = await copies.render(imageSource((await parts).join('\n')), settings, 'png', job);
      return `~DG${name},${toGraphic(image)}`;
    });
    if (!error) events.tell({ command: '^IS', message: `Stored as ${key}` }, job);
    const problem = error ? new Error(error) : await ready;
    if (problem && !copies.removed) events.error(problem, job);
  }
}

module.exports = { Dispatcher };
