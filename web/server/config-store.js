const fs = require('fs');
const path = require('path');
const { StoredFiles, WaitingLabels, defaults: coreDefaults, withNewNames } = require('../../core');

// EBUSY: Docker has mounted the file by itself. The others: only the file can be written, but not its folder
const IRREPLACEABLE = ['EBUSY', 'EACCES', 'EPERM', 'EROFS'];

/** Returns false if the file can neither be renamed nor replaced. */
function tryToReplace(replace) {
  try {
    replace();
    return true;
  } catch (err) {
    if (IRREPLACEABLE.includes(err.code)) return false;
    throw err;
  }
}

/** Write a file for the same users as the one that it replaces, as far as this user may. */
function writeLike({ mode, uid, gid }, file, content) {
  fs.writeFileSync(file, content, { mode: mode & 0o777 });
  try {
    fs.chmodSync(file, mode & 0o777); // without the umask
    fs.chownSync(file, uid, gid);
  } catch {
    // It belongs to the user of the server then
  }
}

// The old file is only replaced by a complete one, so that a full disk or a crash cannot damage it
function writeSettings(file, content) {
  const isLink = fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink();
  // A link stays one, also if there is nothing yet where it leads
  if (isLink && !fs.existsSync(file)) return fs.writeFileSync(file, content);

  const target = isLink ? fs.realpathSync(file) : file;
  const old = fs.statSync(target, { throwIfNoEntry: false });
  const copy = `${target}.tmp`;
  try {
    const isReplaced = tryToReplace(() => {
      if (old) writeLike(old, copy, content);
      else fs.writeFileSync(copy, content);
      fs.renameSync(copy, target);
    });
    if (!isReplaced) fs.writeFileSync(target, content);
  } finally {
    try {
      fs.rmSync(copy, { force: true });
    } catch {
      // What went wrong before is more important
    }
  }
}

/**
 * Keeps the settings of every printer in a file, and what they have stored and their waiting labels in folders
 * beside it.
 * - defaults: other defaults than those of the core
 * - firstPrinter: settings of the printer that exists at the first start
 */
function createStore({ file, defaults: ownDefaults, firstPrinter }) {
  const defaults = { ...coreDefaults, ...ownDefaults };
  let keepsDamaged = false; // the file itself
  const first = (settings) => ({ id: 'printer-1', name: 'Printer 1', ...defaults, ...settings });

  return {
    defaults,
    files: new StoredFiles(path.join(path.dirname(file), 'stored-files')),
    waiting: new WaitingLabels(path.join(path.dirname(file), 'waiting-labels')),
    exists: () => fs.existsSync(file),
    saveError: null, // why the settings are not saved

    /** Resolves once everything is written. Wait for this before the program ends. */
    async finish() {
      await Promise.all([this.files.finish(), this.waiting.finish()]);
    },

    /** There is always at least one printer. */
    load() {
      if (!fs.existsSync(file)) return [first(firstPrinter)];
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        // Before version 5 the file held the settings of a single printer
        if (!saved.printers) return [first(withNewNames(saved))];
        if (saved.printers.length) return saved.printers.map((printer) => ({ ...defaults, ...withNewNames(printer) }));
      } catch (err) {
        console.error('Failed to load the settings:', err.message);
        this.keepDamaged();
      }
      return [first(firstPrinter)];
    },

    /** Somebody may be able to repair the file, so it must not be overwritten. Without a copy, nothing is saved. */
    keepDamaged() {
      const copy = `${file}.damaged-${Date.now()}`;
      try {
        if (!tryToReplace(() => fs.renameSync(file, copy))) fs.copyFileSync(file, copy);
        console.error(`The damaged file is now ${copy}`);
      } catch (err) {
        console.error('Failed to keep the damaged file:', err.message);
        keepsDamaged = true;
      }
    },

    save(printers) {
      try {
        if (keepsDamaged)
          throw new Error(`${file} is damaged, and cannot be copied. Repair or remove it, and start again`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        writeSettings(file, JSON.stringify({ printers }, null, 2));
        this.saveError = null;
      } catch (err) {
        console.error('Failed to save the settings:', err.message);
        this.saveError = `Settings not saved: ${err.message}`;
      }
    },
  };
}

module.exports = { createStore };
