/** Places boxes, circles, ellipses and diagonal lines like a printer. Labelize puts their top left corner at ^FO and ^FT. */
const SMALLEST = { GB: 1, GC: 3, GD: 3, GE: 3 }; // dots
const FIELD_END = /\^(?:FS|FO|FT|XZ)/i;

/**
 * ^FT is the bottom of a graphic, and with right justification both ^FO and ^FT are its right side.
 * This writes the ^FO of its top left corner instead. dpmm is the number of dots per mm.
 */
function placeGraphics(zpl, dpmm) {
  let unit = 1; // dots
  let home = [0, 0];
  let justification = '0'; // of ^FW
  let restore = ''; // the ^LH to go back to after a graphic
  const toDots = (value) => Math.round(parseFloat(value) * unit) || 0;
  const inUnit = ([x, y]) => `${x / unit},${y / unit}`;

  const place = (command, name, [x, y, aligned = justification], field) => {
    const [, kind, size] = [...field.matchAll(/\^(G[BCDE])([^^~]*)/gi)].at(-1) ?? [];
    const isRight = aligned === '1';
    // Without a position, ^FT continues after the last field, and only Labelize knows where that is
    if (!kind || !(name === 'FT' ? x && y : isRight)) return command;

    const graphic = kind.toUpperCase();
    const [width = 0, second = 0, thickness = 0] = size.split(',').map(toDots);
    const height = graphic === 'GC' ? width : second;
    const smallest = Math.max(SMALLEST[graphic], graphic === 'GB' ? thickness : 0);
    // A printer moves what would start outside the label to its edge
    const left = Math.max(home[0] + toDots(x) - (isRight ? Math.max(width, smallest) : 0), 0);
    const top = Math.max(home[1] + toDots(y) - (name === 'FT' ? Math.max(height, smallest) : 0), 0);
    // From the corner of the label, because Labelize ignores the minus sign of ^FO
    restore = `^LH${inUnit(home)}`;
    return `^LH0,0^FO${inUnit([left, top])}`;
  };

  return zpl.replace(/\^(MU|LH|FW|FO|FT|FS)([^^~]*)/gi, (command, code, parameters, offset) => {
    const name = code.toUpperCase();
    const values = parameters.split(',').map((value) => value.trim().toUpperCase() || undefined);
    if (name === 'MU') unit = { D: 1, M: dpmm, I: dpmm * 25.4 }[values[0]] ?? unit;
    if (name === 'LH') home = [toDots(values[0]), toDots(values[1])];
    if (name === 'FW') justification = values[1] ?? justification;
    if (!/^F[OST]$/.test(name)) return command;

    const before = restore;
    restore = '';
    if (name === 'FS') return command + before;
    const [field] = zpl.slice(offset + command.length).split(FIELD_END, 1);
    return before + place(command, name, values, field);
  });
}

module.exports = { placeGraphics };
