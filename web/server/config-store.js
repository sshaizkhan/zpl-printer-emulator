const fs = require('fs');
const path = require('path');
const { StoredFiles, WaitingLabels, defaults: coreDefaults } = require('../../core');

// Returns false for a file that Docker has mounted by itself: it can neither be renamed nor replaced
function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
    return true;
  } catch (err) {
    if (err.code === 'EBUSY') return false;
    throw err;
  }
}

// The old file is only replaced by a complete one, so that a full disk or a crash cannot damage it
function replaceFile(file, content) {
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file; // a link stays one
  const copy = `${target}.tmp`;
  try {
    fs.writeFileSync(copy, content);
    if (!moveFile(copy, target)) fs.writeFileSync(target, content);
  } finally {
    fs.rmSync(copy, { force: true });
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
  const first = (settings) => ({ id: 'printer-1', name: 'Printer 1', ...defaults, ...settings });

  return {
    defaults,
    files: new StoredFiles(path.join(path.dirname(file), 'stored-files')),
    waiting: new WaitingLabels(path.join(path.dirname(file), 'waiting-labels')),
    exists: () => fs.existsSync(file),

    /** Resolves once everything is written. Wait for this before the program ends. */
    async finish() {
      await Promise.all([this.files.saving, this.waiting.saving]);
    },

    /** There is always at least one printer. */
    load() {
      if (!fs.existsSync(file)) return [first(firstPrinter)];
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        // Before version 5 the file held the settings of a single printer
        if (!saved.printers) return [first(saved)];
        if (saved.printers.length) return saved.printers.map((printer) => ({ ...defaults, ...printer }));
      } catch (err) {
        console.error('Failed to load the settings:', err.message);
        this.keepDamaged();
      }
      return [first(firstPrinter)];
    },

    /** Somebody may be able to repair the file, so it must not be overwritten. */
    keepDamaged() {
      const copy = `${file}.damaged-${Date.now()}`;
      try {
        if (!moveFile(file, copy)) fs.copyFileSync(file, copy);
        console.error(`The damaged file is now ${copy}`);
      } catch (err) {
        console.error('Failed to keep the damaged file:', err.message);
      }
    },

    save(printers) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        replaceFile(file, JSON.stringify({ printers }, null, 2));
      } catch (err) {
        console.error('Failed to save the settings:', err.message);
      }
    },
  };
}

module.exports = { createStore };
