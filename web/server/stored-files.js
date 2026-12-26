const { mkdir, rename, rm, writeFile } = require('fs/promises');
const fs = require('fs');
const path = require('path');

const isFile = (file) =>
  /^[EBA]$/.test(file?.drive) &&
  [file.name, file.extension, file.zpl].every((value) => typeof value === 'string') &&
  file.size >= 0;

/**
 * Keeps what printers have stored on their drives, in one JSON file for each printer. The names of
 * stored objects are only in its content, never in a path.
 */
class StoredFiles {
  constructor(folder) {
    this.folder = folder;
    this.unsaved = new Map(); // printer ID -> function that returns its files
    this.saving = null; // promise while files are being written
  }

  load(printerId) {
    try {
      const file = this._path(printerId);
      if (!fs.existsSync(file)) return [];
      return JSON.parse(fs.readFileSync(file, 'utf8')).files.filter(isFile);
    } catch (err) {
      console.error(`Failed to load the stored files of ${printerId}:`, err.message);
      return [];
    }
  }

  /** Save in the background. read() returns the files, and is called once when many change at a time. */
  save(printerId, read) {
    this.unsaved.set(printerId, read);
    this.saving ??= this._saveAll();
  }

  remove(printerId) {
    this.save(printerId, () => []);
  }

  _path(printerId) {
    return path.join(this.folder, `${encodeURIComponent(printerId)}.json`);
  }

  async _saveAll() {
    await new Promise(setImmediate); // until the printer has read the whole job
    while (this.unsaved.size) {
      const [[printerId, read]] = this.unsaved;
      this.unsaved.delete(printerId);
      try {
        await this._write(this._path(printerId), read());
      } catch (err) {
        console.error(`Failed to save the stored files of ${printerId}:`, err.message);
      }
    }
    this.saving = null;
  }

  // The old file is only replaced by a complete one
  async _write(file, files) {
    if (!files.length) return rm(file, { force: true });
    await mkdir(this.folder, { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify({ files }));
    await rename(`${file}.tmp`, file);
  }
}

module.exports = { StoredFiles };
