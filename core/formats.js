/**
 * Finds the labels in ZPL. Like a printer, only a format from ^XA to ^XZ that has
 * something to print is a label.
 */
const PRINTS = /\^(?:F[DV]|SN|G[BCDEFS]|XG|XF|IM|IL)/i; // fields, graphics and recalled images or formats

/** Where the last ^XA or ^XZ is, or -1. */
const lastOf = (zpl, command) => {
  const [caret, x, letter] = command;
  const written = [x, x.toLowerCase()].flatMap((one) =>
    [letter, letter.toLowerCase()].map((other) => caret + one + other)
  );
  return Math.max(...written.map((text) => zpl.lastIndexOf(text)));
};

/** Whether ZPL stops in the middle of a label. */
const isUnfinished = (zpl) => lastOf(zpl, '^XA') > lastOf(zpl, '^XZ');

const isLabel = (zpl) => PRINTS.test(zpl.slice(Math.max(zpl.search(/\^XA/i), 0)));

/** Whether so much of a format prints nothing, because it only has settings, or is stored instead. */
const printsNothing = (zpl) => !isLabel(zpl) || /\^DF|\^IS[^,^~]*,\s*N/i.test(zpl);

/**
 * Split data into its formats, in order. Each is one of:
 * - { zpl }: a format with what was sent just before its ^XA, or commands without a format
 * - { error }: why fields that were meant to be printed are not
 */
function splitFormats(data) {
  const found = [];
  for (const part of data.split(/(?<=\^XZ)/i)) {
    const zpl = part.trimStart();
    if (!zpl) continue;
    const start = zpl.search(/\^XA/i);
    const before = start < 0 ? zpl : zpl.slice(0, start);
    const format = start < 0 ? '' : zpl.slice(start);

    const hasStrayFields = PRINTS.test(before);
    if (hasStrayFields) found.push({ error: 'Fields without ^XA before them are not printed' });
    if (PRINTS.test(format) && !/\^XZ$/i.test(format)) {
      found.push({ error: 'A label without ^XZ at its end is not printed' });
    } else if (!hasStrayFields) found.push({ zpl });
    else if (isLabel(format)) found.push({ zpl: format });
  }
  return found;
}

module.exports = { isLabel, isUnfinished, lastOf, printsNothing, splitFormats };
