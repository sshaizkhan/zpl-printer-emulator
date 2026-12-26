/** The paper of the examples that print labels: small, so that the labels before the last one stay visible. */
export const PAPER = { density: '8', width: '4', height: '2', unit: '1' };

/** A label from the lines of its ZPL. */
export const label = (...lines) => ['^XA', ...lines, '^XZ'].join('\n');

/** The first parameters of nearly every barcode command. */
export const ORIENTATION = { name: 'o', text: 'Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°.' };
export const HEIGHT = { name: 'h', text: 'Height of the bars, in dots.' };
export const LINE = { name: 'f', text: '`Y` prints the text of the barcode, `N` does not.' };
export const ABOVE = { name: 'g', text: '`Y` puts this text above the bars, `N` below.' };
