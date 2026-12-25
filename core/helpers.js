// Shared by the web server and the desktop app
const { randomUUID } = require('crypto');
const defaults = require('./defaults');

const FIRST_PORT = 9100;

// Settings of a printer to add to the given ones, on the first port that none of them uses
function newPrinter(printers, { name, ...settings } = {}) {
  const usedPorts = new Set(printers.map((printer) => Number(printer.port)));
  let port = FIRST_PORT;
  while (usedPorts.has(port)) port++;
  return {
    ...defaults,
    ...settings,
    id: `printer-${randomUUID()}`,
    name: name || `Printer ${printers.length + 1}`,
    port: String(port),
  };
}

const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b' };

// ZPL that is typed or copied from source code can contain line breaks as \n
const unescapeZpl = (text) => text.replace(/\\([ntrb])/g, (_, letter) => ESCAPES[letter]);

module.exports = { newPrinter, unescapeZpl };
