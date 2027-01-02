/** Texts in font 0: how wide they are, where their lines end, and how they are written in ZPL. */
const { widthInFont0 } = require('../font-widths');

const SAFE = 1.012; // a printer can need a bit more than what was measured

const escapeHex = (text) =>
  text.replace(/[\^~_\r\n]/g, (character) => `_${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

/** The data of a field: { hex, text }. hex is ^FH, if a character would otherwise be a command, or be left out */
const escapeData = (data) => (/[\^~\r\n]/.test(data) ? { hex: '^FH', text: escapeHex(data) } : { hex: '', text: data });

/** In dots, for a font of this height. Letters with an accent are as wide as without, and unknown ones as wide as high */
function widthOf(text, height) {
  let width = 0;
  for (const character of text) {
    const [base] = character.normalize('NFD');
    width += widthInFont0(character, height) ?? widthInFont0(base, height) ?? height;
  }
  return width * SAFE;
}

/** Splits a text into lines between its words. Returns null if a word is too wide. */
function wrap(text, height, room) {
  const lines = [''];
  for (const word of text.split(/\s+/)) {
    const longer = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (widthOf(longer, height) <= room) lines[lines.length - 1] = longer;
    else if (widthOf(word, height) > room) return null;
    else lines.push(word);
  }
  return lines;
}

/** align: L, C or R. lines: how many it has in this width */
function writeText({ text, height, align, lines, pitch }, { x, y, width }) {
  const isBlock = align !== 'L' || lines > 1;
  const { hex, text: data } = escapeData(isBlock ? text.replaceAll('\\', '\\\\') : text);
  const block = isBlock ? `^FB${Math.floor(width)},${lines},${pitch - height},${align},0` : '';
  // A printer counts a space after the last line, and moves it to the left by that, unless it ends with \&
  const end = align === 'L' ? '' : '\\&';
  return `^FO${Math.round(x)},${Math.round(y)}^A0N,${height},${height}${block}${hex}^FD${data}${end}^FS`;
}

module.exports = { escapeData, widthOf, wrap, writeText };
