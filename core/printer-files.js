const fs = require('fs');
const path = require('path');

const RETRY_MS = 5000; // the disk can have room later, or the folder can be written

/**
 * Keeps a list for each printer in one JSON file, so that the printer has it again after a restart. Names of the
 * content are never in a path. This is what StoredFiles and WaitingLabels have in common. what names the list
 * in messages, and delay is how long changes are collected before they are written, in milliseconds.
 *
 * A list that cannot be saved is tried again until it is. errorOf() tells why, and so does onError(message), once.
 */
class PrinterFiles {
  constructor(folder, { what, delay = 0 }) {
    this.folder = folder;
    this.what = what;
    this.delay = delay;
    this.unsaved = new Map(); // printer ID -> function that returns its list
    this.failed = new Map(); // printer ID -> { read, error } of the last try
    this.onError = () => {};
    this.saving = null; // promise while files are being written
  }

  /** What a file has for a list, and the other way round. unpack() leaves out what is damaged. */
  pack(list) {
    return { [this.what]: list };
  }

  unpack(content) {
    return content[this.what];
  }

  load(printerId) {
    try {
      const file = this._path(printerId);
      if (!fs.existsSync(file)) return [];
      return this.unpack(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (err) {
      console.error(`Failed to load the ${this.what} of ${printerId}:`, err.message);
      return [];
    }
  }

  /** Save in the background. read() returns the list, and is called once when much changes at a time. */
  save(printerId, read) {
    this.unsaved.set(printerId, read);
    this.saving ??= this._saveAll();
  }

  /** Resolves once everything is written, after a last try for what was not. Wait for this before the program ends. */
  async finish() {
    await this.saving;
    if (this.failed.size) await (this.saving ??= this._saveAll());
  }

  /** Why the list of a printer is not saved, or null. */
  errorOf(printerId) {
    return this.failed.get(printerId)?.error ?? null;
  }

  remove(printerId) {
    this.save(printerId, () => []);
  }

  _path(printerId) {
    return path.join(this.folder, `${encodeURIComponent(printerId)}.json`);
  }

  async _saveAll() {
    clearTimeout(this.timer);
    for (const [printerId, { read }] of this.failed) {
      if (!this.unsaved.has(printerId)) this.unsaved.set(printerId, read);
    }
    while (this.unsaved.size) {
      // At least until the printer has read the whole job
      await new Promise((resolve) => (this.delay ? setTimeout(resolve, this.delay) : setImmediate(resolve)));
      const lists = [...this.unsaved];
      this.unsaved.clear();
      for (const [printerId, read] of lists) {
        try {
          await this._write(this._path(printerId), read());
          this.failed.delete(printerId);
        } catch (err) {
          this._keepFailed(printerId, read, err);
        }
      }
    }
    this.saving = null;
    if (this.failed.size) this.timer = setTimeout(() => (this.saving ??= this._saveAll()), RETRY_MS).unref();
  }

  _keepFailed(printerId, read, { message }) {
    const error = `${this.what[0].toUpperCase()}${this.what.slice(1)} not saved: ${message}`;
    const isNew = error !== this.errorOf(printerId);
    this.failed.set(printerId, { read, error });
    if (!isNew) return;
    console.error(`Failed to save the ${this.what} of ${printerId}:`, message);
    this.onError(error);
  }

  // The old file is only replaced by a complete one
  async _write(file, list) {
    const { mkdir, rename, rm, writeFile } = fs.promises;
    if (!list.length) return rm(file, { force: true });
    await mkdir(this.folder, { recursive: true });
    try {
      await writeFile(`${file}.tmp`, JSON.stringify(this.pack(list)));
      await rename(`${file}.tmp`, file);
    } catch (err) {
      await rm(`${file}.tmp`, { force: true }).catch(() => {}); // it takes room on a full disk
      throw err;
    }
  }
}

module.exports = { PrinterFiles };
