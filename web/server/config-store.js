const fs = require('fs');
const path = require('path');
const { defaults: coreDefaults } = require('../../core');

const CONFIG_FILE = path.join(process.env.CONFIG_DIR || __dirname, 'config.json');

const defaults = { ...coreDefaults, path: '/tmp/labels' };
const firstPrinter = (settings) => ({ id: 'printer-1', name: 'Printer 1', ...defaults, ...settings });

/** The saved settings of every printer. There is always at least one. */
function loadPrinters() {
  if (!fs.existsSync(CONFIG_FILE)) return [firstPrinter()];
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    // Before version 5 the file held the settings of a single printer
    if (!saved.printers) return [firstPrinter(saved)];
    if (saved.printers.length) return saved.printers.map((printer) => ({ ...defaults, ...printer }));
  } catch (err) {
    console.error('Failed to load the settings:', err.message);
  }
  return [firstPrinter()];
}

function savePrinters(printers) {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ printers }, null, 2));
  } catch (err) {
    console.error('Failed to save the settings:', err.message);
  }
}

module.exports = { defaults, loadPrinters, savePrinters };
