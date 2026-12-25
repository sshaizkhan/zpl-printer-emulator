/**
 * Finds the labels in ZPL. Like a printer, only a format from ^XA to ^XZ that has
 * something to print is a label.
 */
const PRINTS = /\^(?:F[DV]|SN|G[BCDEFS]|XG|XF|IM|IL)/i; // fields, graphics and recalled images or formats
const STORES = /\^DF/i; // the printer keeps such a format instead of printing it

const isLabel = (format) => PRINTS.test(format) && !STORES.test(format);

/**
 * Split data into its formats, in order. Each is one of:
 * - { label }: ZPL to print, with the graphics (~DG, ~DY) and settings sent just before ^XA
 * - { ignored }: ZPL that prints nothing, such as ^XA^PW812^XZ or ~JR
 * - { error }: why fields that were meant to be printed are not
 */
function splitFormats(data) {
  const found = [];
  for (const part of data.split(/(?<=\^XZ)/i)) {
    const zpl = part.trim();
    if (!zpl) continue;
    const start = zpl.search(/\^XA/i);
    const before = start < 0 ? zpl : zpl.slice(0, start);
    const format = start < 0 ? '' : zpl.slice(start);

    const hasStrayFields = PRINTS.test(before);
    if (hasStrayFields) found.push({ error: 'Fields without ^XA before them are not printed' });
    if (!isLabel(format)) {
      if (!hasStrayFields) found.push({ ignored: zpl });
    } else if (!/\^XZ$/i.test(format)) found.push({ error: 'A label without ^XZ at its end is not printed' });
    else found.push({ label: hasStrayFields ? format : part.trimStart() });
  }
  return found;
}

module.exports = { splitFormats };
