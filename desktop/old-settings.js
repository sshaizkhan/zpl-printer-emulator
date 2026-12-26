/** Until version 6.1, the app kept its printers in the localStorage of its page. */
const { isTruthy, newPrinter } = require('../core');

// Settings were stored as text, and one that was not set as "null"
function toSetting(value, usual) {
  if (typeof usual === 'boolean') return isTruthy(value);
  return value === null || value === 'null' ? usual : value;
}

function toPrinter(saved, defaults) {
  const known = Object.entries(defaults).filter(([name]) => name in saved);
  return {
    ...defaults,
    ...saved,
    ...Object.fromEntries(known.map(([name, usual]) => [name, toSetting(saved[name], usual)])),
  };
}

/** The printers in the items of localStorage, with the one that was selected first. */
function parseOldSettings(items, defaults) {
  const saved = JSON.parse(items.printers ?? '[]');
  if (saved.length === 0) {
    // Before the app had several printers, each setting was an item of its own
    const single = Object.fromEntries(Object.entries(items).filter(([name]) => name in defaults));
    if (Object.keys(single).length === 0) return [];
    saved.push({ ...newPrinter([]), isOn: true, ...single });
  }
  const isActive = ({ id }) => id === items.activePrinterId;
  const printers = saved.map((printer) => toPrinter(printer, defaults));
  return [...printers.filter(isActive), ...printers.filter((printer) => !isActive(printer))];
}

module.exports = { parseOldSettings };
