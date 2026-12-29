/**
 * Records what a printer receives and what it does, to do the same again with another one: see replay.js.
 *
 * A recording is { format, version, emulator, redacted, duration, time, settings, memory, waiting, connections, files,
 * events }. Its events are those of trace.js, with n (the number, from 1) and at (milliseconds since the start). Bytes are Base64.
 * time is what the clock of the printer showed at the start, see localTime().
 * Printed labels only have a fingerprint of their ZPL and image.
 *
 * A redacted one has no label data, replies, messages, names or serial number. It shows what happened and when, but
 * cannot be replayed.
 */
const { version: emulator } = require('./package.json');
const { localTime } = require('./clock');
const { commandName, pickSettings } = require('./trace');

const FORMAT = 'zpl-printer-recording';
const VERSION = 1;
const MAX_BYTES = 4000000; // of ZPL, replies, stored files and waiting labels, so that the server accepts the recording again
const MAX_EVENTS = 20000;
const SECRET = ['serialNumber', 'host'];

/** A short text that differs for different data. It is not for security. */
function fingerprint(data) {
  let [one, two] = [0xdeadbeef, 0x41c6ce57];
  for (const byte of Buffer.from(data)) {
    one = Math.imul(one ^ byte, 2654435761);
    two = Math.imul(two ^ byte, 1597334677);
  }
  one = Math.imul(one ^ (one >>> 16), 2246822507) ^ Math.imul(two ^ (two >>> 13), 3266489909);
  two = Math.imul(two ^ (two >>> 16), 2246822507) ^ Math.imul(one ^ (one >>> 13), 3266489909);
  return [two, one].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('');
}

const withoutSecrets = (settings) =>
  Object.fromEntries(Object.entries(settings).filter(([key]) => !SECRET.includes(key)));

function toRecord({ data, zpl, image, ...event }, redacted) {
  const { type } = event;
  if (redacted) {
    if (type === 'command') event = { ...event, command: commandName(event.command), message: undefined };
    if (type === 'error' || type === 'not-saved') event = { ...event, message: undefined };
    if (type === 'rendered' && event.error) event = { ...event, error: true };
    if (type === 'settings') event = { ...event, changes: withoutSecrets(event.changes) };
    if (type === 'zpl-settings') event = { type };
    return event;
  }
  if (data) event.data = data.toString('base64');
  if (type === 'printed') Object.assign(event, { zpl: fingerprint(zpl), image: image && fingerprint(image) });
  return event;
}

class Recorder {
  /** redacted: false also records label data and replies. */
  constructor(printer, { redacted = true } = {}) {
    this.printer = printer;
    this.redacted = redacted;
    this.events = [];
    this.bytes = 0;
    this.isFull = false; // it has stopped, because it has too much data
    this.started = printer.clock.now();
    this.duration = null; // while it goes on

    const settings = { ...pickSettings(printer.configs), labelsLeft: printer.configs.labelsLeft ?? null };
    this.start = { settings: redacted ? withoutSecrets(settings) : settings, files: this._files() };
    if (!redacted) {
      const { snapshot } = printer;
      Object.assign(this.start, { time: localTime(this.started) }, snapshot);
      this.bytes += JSON.stringify([snapshot.waiting, snapshot.memory.active]).length;
    }
    this.onTrace = (event) => this._add(event);
    printer.on('trace', this.onTrace);
  }

  // Without the content of what is too large, or not stored completely
  _files() {
    return [...this.printer.storage.files.values()].map(({ drive, name, extension, size, zpl }) => {
      const file = { drive, name, extension, size };
      if (this.redacted) return { drive, size };
      if (zpl === undefined || this.bytes + zpl.length > MAX_BYTES / 2) return file;
      this.bytes += zpl.length;
      return { ...file, zpl };
    });
  }

  _add(event) {
    this.bytes += event.data?.length ?? 0;
    if (this.bytes > MAX_BYTES || this.events.length === MAX_EVENTS) {
      this.isFull = true;
      this.stop();
      return;
    }
    const at = Math.round((this.printer.clock.now() - this.started) * 1000) / 1000;
    this.events.push({ n: this.events.length + 1, at, ...toRecord(event, this.redacted) });
  }

  stop() {
    this.duration ??= Math.round((this.printer.clock.now() - this.started) * 1000) / 1000;
    this.printer.off('trace', this.onTrace);
  }

  get summary() {
    const { redacted, isFull, bytes, duration } = this;
    return { redacted, running: duration === null, full: isFull, events: this.events.length, bytes };
  }

  get recording() {
    const duration = this.duration ?? this.printer.clock.now() - this.started;
    const { redacted, start, events } = this;
    return { format: FORMAT, version: VERSION, emulator, redacted, duration, ...start, events };
  }
}

module.exports = { FORMAT, MAX_EVENTS, Recorder, VERSION };
