const fs = require('fs');
const path = require('path');
const { StoredFiles, WaitingLabels, defaults: coreDefaults } = require('../../core');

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
      }
      return [first(firstPrinter)];
    },

    save(printers) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ printers }, null, 2));
      } catch (err) {
        console.error('Failed to save the settings:', err.message);
      }
    },
  };
}

module.exports = { createStore };
