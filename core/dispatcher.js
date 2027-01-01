/** Reads what a printer has received, and gives each part of it to whom it is for: commands, stored files and labels. */
const { findMisreadText } = require('./character-sets');
const { MAX_COPIES, printQuantity } = require('./copies');
const { isUnfinished, lastOf, printsNothing, splitFormats } = require('./formats');
const { addDefaults } = require('./label-defaults');
const { imageSource, toGraphic } = require('./images');
const { partsOf } = require('./storage');

const ONLY_PREFIXES = /^(?=.*C[CDT])(?:\s|\^X[AZ]|[\^~]C(?:C\^|T~|D,))*$/is; // told when they change
const REFUSED = 'refused';
const TOO_LARGE = 'too large'; // refused because of the limit of bytes
const isRefused = (result) => result === REFUSED || result === TOO_LARGE;

// Returns the decoded data (latin1), or null when the input is not strictly base64.
// Buffer.from() silently skips invalid characters, so ZPL such as "CT~~CD,~CC^~CT~"
// (the prefix sent by Zebra drivers) would otherwise be decoded into garbage.
function decodeBase64(text) {
  const compact = text.replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return null;
  }
  return Buffer.from(compact, 'base64').toString('latin1');
}

const shorten = (zpl) => (zpl.length > 40 ? `${zpl.slice(0, 40)}...` : zpl);

/** engine, copies and capacity are those of the files with these names. events: see printer.js */
class Dispatcher {
  constructor({ configs, clock, commands, storage, engine, copies, capacity, events }) {
    Object.assign(this, { configs, clock, commands, storage, engine, copies, capacity, events });
    this.misread = null; // the last warning about it, which is told once, not for every label
    this.labelCount = 0; // since the start, for the numbers in trace events
  }

  /**
   * Handle the job with this number. data is a Buffer. See receive() of VirtualPrinter. onRefused gets how many labels
   * were refused, before the others are printed. With onTooLarge, a label that maxPendingBytes refuses ends the job:
   * nothing after it is handled, its labels count as refused too, and onTooLarge is called right away, after onResponse.
   */
  async receive(data, job, onResponse, { onRefused = () => {}, onTooLarge } = {}) {
    const { prefixes } = this.commands;
    let sent = data.toString('latin1'); // binary images are gone after formats(), so the rest can be read as UTF-8
    if (!prefixes.startsCommand(sent)) {
      const decoded = decodeBase64(sent);
      if (decoded && (decoded.includes(prefixes.current.CC) || decoded.includes(prefixes.current.CT))) sent = decoded;
    }
    const before = prefixes.description;
    let response = '';
    let labelData = '';
    const labels = [];
    let hasQuery = false; // a query such as ^HH was taken out of the current label
    const isOver = () => !!onTooLarge && labels.includes(TOO_LARGE);
    let stateAtEnd = null; // the prefixes when the job was over. What follows is only read to count its labels
    for (const { zpl, undo } of prefixes.formats(sent)) {
      const text = Buffer.from(zpl, 'latin1').toString('utf8');
      // A command applies to the labels before it, not to those after it
      const parts = this.commands.split(text);
      for (const [i, part] of parts.entries()) {
        if (i % 2 === 0) {
          labelData += part;
          // ^XA^HH^XZ is not a label: only ^XA^XZ is left of it
          if (hasQuery) labelData = labelData.replace(/^\s*\^XA\s*\^XZ/i, '');
          if (/\^XZ/i.test(part)) hasQuery = false;
          if (i === parts.length - 1) break;
          const end = isUnfinished(labelData) ? lastOf(labelData, '^XA') : labelData.length;
          labels.push(...this._addLabels(labelData.slice(0, end), job, { stops: !!onTooLarge, isOver: isOver() }));
          labelData = labelData.slice(end);
        } else {
          if (part.startsWith('^')) hasQuery = true;
          if (!isOver()) response += this._runCommand(part, job);
        }
      }
      const last = this._addLabels(labelData, job, { stops: !!onTooLarge, isOver: isOver() }); // what follows the last command
      labelData = '';
      if (last.some(isRefused)) undo();
      labels.push(...last);
      if (isOver()) stateAtEnd ??= prefixes.state;
    }
    if (stateAtEnd) Object.assign(prefixes, stateAtEnd);
    if (prefixes.description !== before) this.events.tell({ command: '^CC', message: prefixes.description }, job);
    if (response) onResponse(Buffer.from(response, 'utf8'));
    const refused = labels.filter(isRefused).length;
    if (refused) onRefused(refused);
    if (isOver()) onTooLarge();

    this.engine.run();
    await Promise.all(labels);
    return refused;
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
    if (command === '~JA' || command === '~JR') engine.cancel();
    if (wasPaused !== configs.zplPrinterPaused) events.configChanged();
    events.tell({ command: command.trim(), ...result }, job);
    return result.response || '';
  }

  // Returns REFUSED, TOO_LARGE or a promise per label, which resolves once it is printed, held or cancelled.
  // stops: whether nothing after a label that is too large is handled. isOver: whether there was one before.
  _addLabels(data, received, { stops, isOver }) {
    const labels = []; // and images
    for (const { zpl, error } of splitFormats(data)) {
      if (isOver || (stops && labels.includes(TOO_LARGE))) {
        if (!error && !printsNothing(zpl)) labels.push(REFUSED);
      } else if (error) this.events.error(new Error(error), received);
      else labels.push(...this._addFormat(zpl, received));
    }
    return labels;
  }

  // The same for one of splitFormats()
  _addFormat(sent, received) {
    const { events } = this;
    const { zpl, graphics, prints, images, messages, errors, problem } = this._process(sent);
    if (problem) {
      // Nothing of the label counts, but what was sent before its ^XA does, such as a ~DG
      const before = sent.slice(0, sent.search(/\^XA/i));
      const others = before.trim() ? this._addFormat(before, received) : [];
      for (const message of errors) events.error(new Error(message), received);
      events.error(new Error(`A label is not printed, because the printer is full: ${problem.message}`), received);
      return [...others, problem.limit === 'bytes' ? TOO_LARGE : REFUSED];
    }
    for (const message of errors) events.error(new Error(message), received);
    for (const message of messages) events.tell(message, received);
    const { media, changes, warnings } = this.commands.media.read(zpl ?? '');
    const complete = addDefaults(zpl ?? '', media.defaults, this.configs.density);
    const fonts = this.storage.fontFilesOf(complete); // also with the letters of earlier labels
    const parts = partsOf(zpl, [...new Set([...graphics, ...fonts])]);
    const labels = images.map((image) => this._storeImage(image, parts, media, received));
    if (prints) {
      for (const { command, message } of warnings) events.tell({ command, message }, received);
      this._warnOfMisread(complete, received);
      labels.push(this._addLabel(zpl, parts, media, received));
    } else if (changes.length) {
      for (const change of changes) events.tell(change, received);
    } else if (zpl && !messages.length && !errors.length && !images.length && !ONLY_PREFIXES.test(zpl)) {
      events.tell({ command: shorten(zpl.trim()), message: 'Ignored, it prints nothing' }, received);
    }
    return labels;
  }

  // UTF-8 without ^CI28 is easy to overlook in tests, and wrong on each label
  _warnOfMisread(zpl, received) {
    const misread = findMisreadText(zpl);
    if (misread && misread.message !== this.misread) this.events.tell({ ...misread, type: 'warning' }, received);
    this.misread = misread?.message ?? null;
  }

  // What Storage.process() returns, and as problem why the printer is too full for the label. Then no file has changed.
  _process(sent) {
    let processed;
    this.storage.attempt(() => {
      processed = this.storage.process(sent, this.commands.media.defaults.CI);
      const { zpl, prints } = processed;
      if (prints) processed.problem = this.capacity.findProblem(printQuantity(zpl).copies, Buffer.byteLength(zpl));
      return !processed.problem;
    });
    return processed;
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
      const image = await copies.render(
        imageSource(addDefaults((await parts).join('\n'), forMedia.defaults, this.configs.density)),
        settings,
        'png',
        job
      );
      return `~DG${name},${toGraphic(image)}`;
    });
    if (!error) events.tell({ command: '^IS', message: `Stored as ${key}` }, job);
    const problem = error ? new Error(error) : await ready;
    if (problem && !copies.removed) events.error(problem, job);
  }
}

module.exports = { Dispatcher };
