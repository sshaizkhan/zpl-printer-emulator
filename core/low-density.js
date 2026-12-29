/**
 * ^JMB halves the dots per mm: each dot of the label is two dots wide and high on the paper. So a label is drawn on paper
 * with half as many dots, and then doubled.
 */
const { readRows, toGraphicField } = require('./raster');

const COMMANDS = /\^(JM\s*[AB]|FS)/gi;

/** Whether the dots of a label are doubled. The last ^JM before the first ^FS counts. */
function isDoubled(zpl) {
  let found = false;
  for (const [, command] of zpl.slice(Math.max(zpl.search(/\^XA/i), 0)).matchAll(COMMANDS)) {
    if (/^FS/i.test(command)) break;
    found = /B$/i.test(command);
  }
  return found;
}

/** How many dots a label with doubled ones has on this many of the paper. */
const halve = (dots) => Math.ceil(dots / 2);

/** ^PW is about the dots of the printer, also in such a label. */
const halvePrintWidth = (zpl) =>
  zpl.replace(/(\^PW\s*)(\d*\.?\d+)/gi, (_, name, width) => name + parseFloat(width) / 2);

/** A label that prints an image { width, height, data } with doubled dots, up to this size in dots. */
function doubleDots(image, { width, height }) {
  const rows = readRows(image);
  const dots = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => !!rows[y >> 1]?.[x >> 1])
  );
  return `^XA^FO0,0${toGraphicField(dots)}^FS^XZ`;
}

module.exports = { doubleDots, halve, halvePrintWidth, isDoubled };
