/** Turns the fields of a label that is printed sideways, so that it is read with its left side at the top of the paper. */

const TEXT = /^(\^FO)(\d+),(\d+)(\^FR)?\^A0N,(\d+),\d+(?:\^FB\d+,(\d+),(-?\d+))?/;
const BOX = /^\^FO(\d+),(\d+)(\^FR)?\^GB(\d+),(\d+),(\d+)/;

/** width: of the paper. Barcodes are written turned by barcodes.js, which knows how high they are. */
function turnField(field, width) {
  const box = BOX.exec(field);
  if (box) {
    const [x, y, , wide, high, line] = box.slice(1).map(Number);
    return field.replace(BOX, `^FO${width - y - high},${x}${box[3] ?? ''}^GB${high},${wide},${line}`);
  }
  const text = TEXT.exec(field);
  if (!text) {
    if (field.includes('^BY')) return field;
    throw new Error(`${field} cannot be turned`);
  }
  const [x, y, , height, lines = 1, space = 0] = text
    .slice(2)
    .map((each) => (each === undefined ? each : Number(each)));
  const at = Math.max(width - y - lines * (height + space), 0);
  return field.replace(/^\^FO\d+,\d+/, `^FO${at},${x}`).replace('^A0N', '^A0R');
}

module.exports = { turnField };
