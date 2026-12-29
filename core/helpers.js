// Shared by the web server and the desktop app
const { randomUUID } = require('crypto');
const defaults = require('./defaults');

const FIRST_PORT = 9100;

/**
 * Settings of a printer to add to the given ones, on the first port that none of them uses. busyPorts are not free
 * either. Without a name, it gets one that no other printer has.
 */
function newPrinter(printers, { name, ...settings } = {}, busyPorts = []) {
  const usedPorts = new Set([...printers.map((printer) => Number(printer.port)), ...busyPorts]);
  let port = FIRST_PORT;
  while (usedPorts.has(port)) port++;
  const names = new Set(printers.map((printer) => printer.name));
  let number = printers.length + 1;
  while (names.has(`Printer ${number}`)) number++;
  return {
    ...defaults,
    ...settings,
    id: `printer-${randomUUID()}`,
    name: name || `Printer ${number}`,
    port: String(port),
  };
}

const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b' };

// ZPL that is typed or copied from source code can contain line breaks as \n
const unescapeZpl = (text) => text.replace(/\\([ntrb])/g, (_, letter) => ESCAPES[letter]);

module.exports = { newPrinter, unescapeZpl };
