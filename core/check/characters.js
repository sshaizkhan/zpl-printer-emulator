/** Finds the characters of texts that a font of the emulator does not have. They would be left out of the label. */
const { PNG } = require('pngjs');
const { render } = require('../render');

const SIDE = 0.5; // inches
const VISIBLE = /[^\0-\x7f\s\p{C}\p{M}\p{Z}]/u;
const MAX_CHARACTERS = 50; // of one text
const known = new Map(); // font and character => whether it is printed

async function isPrinted(font, character) {
  const key = font + character;
  if (!known.has(key)) {
    const size = { density: '8dpmm', width: SIDE, height: SIDE, unit: '1' };
    const image = PNG.sync.read(await render(`^XA^CI28^FO20,20^A${font}N,40^FD${character}^FS^XZ`, size));
    known.set(
      key,
      image.data.some((value, i) => i % 4 === 0 && value < 128)
    );
  }
  return known.get(key);
}

/** The characters of a text that this built-in font, such as "0", does not print. */
async function findMissing(font, text) {
  const characters = [...new Set(text)].filter((character) => VISIBLE.test(character)).slice(0, MAX_CHARACTERS);
  const missing = [];
  for (const character of characters) if (!(await isPrinted(font, character))) missing.push(character);
  return missing;
}

module.exports = { findMissing };
