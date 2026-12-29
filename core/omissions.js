/** Finds the barcodes that cannot be drawn, because one of them keeps Labelize from drawing the whole label. */
const { isBarcode } = require('./character-sets');
const { CONTENT, SETUP, groupFields, tokenize } = require('./tokens');

const BARCODE = /^B[^Y]$/;
const MAX_OMITTED = 50; // each takes time to find, and nothing else is printed meanwhile

const isPrinted = ({ code }) => BARCODE.test(code) || CONTENT.test(code);
const isSetting = ({ name, code }) => name === '^XA' || name === '^XZ' || SETUP.test(code);

const toZpl = (fields) =>
  fields
    .flat()
    .map(({ text }) => text)
    .join('');

/**
 * findProblem(zpl) tells why a label cannot be drawn, or null. Returns { rest, omitted }: the label without such barcodes,
 * and [{ number, command, reason }] for each of them. number counts the barcodes of the label from 0. If there are too many
 * of them, some stay in the label.
 */
function omitBarcodes(zpl, findProblem) {
  const start = Math.max(zpl.search(/\^XA/i), 0);
  const fields = groupFields(tokenize(zpl.slice(start)));
  const barcodes = fields.filter(isBarcode);
  const reasons = new Map(); // by the field

  // Only the chosen barcodes, with the settings that count for them
  const only = (chosen) => fields.map((field) => (chosen.has(field) ? field : field.filter(isSetting)));
  const search = (chosen) => {
    if (reasons.size === MAX_OMITTED) return;
    const reason = findProblem(toZpl(only(new Set(chosen))));
    if (!reason) return;
    if (chosen.length === 1) {
      reasons.set(chosen[0], reason);
      return;
    }
    const half = Math.ceil(chosen.length / 2);
    search(chosen.slice(0, half));
    search(chosen.slice(half));
  };
  if (barcodes.length) search(barcodes);

  // Other commands of such a field can count for the whole label
  const rest = fields.map((field) => (reasons.has(field) ? field.filter((token) => !isPrinted(token)) : field));
  return {
    rest: zpl.slice(0, start) + toZpl(rest),
    omitted: Array.from(reasons, ([field, reason]) => ({
      number: barcodes.indexOf(field),
      command: field.findLast(({ code }) => BARCODE.test(code)).name,
      reason,
    })),
  };
}

module.exports = { omitBarcodes };
