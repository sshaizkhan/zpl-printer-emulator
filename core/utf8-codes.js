/** Corrects the characters of ^FH codes that Labelize reads in another way than a printer. */
const { changeCodes, decodeHex, indicatorOf } = require('./hex');
const { groupFields, tokenize } = require('./tokens');

const NATIONAL = /^(?:[1-9]|1[0-2])$/; // these ^CI also have other characters below 0x80

/** Writes the codes in texts as UTF-8 with ^CI28, because Labelize reads few of the others as a printer does. */
function toUtf8(zpl) {
  if (!/\^FH/i.test(zpl)) return zpl;
  let charset = '0';
  return groupFields(tokenize(zpl))
    .flatMap((tokens) => {
      const characterSet = tokens.findLast(({ name }) => name === '^CI');
      if (characterSet) charset = String(parseInt(characterSet.parameters) || 0);
      const indicator = indicatorOf(tokens);
      const isBarcode = tokens.some(({ name }) => /^\^B[^Y]$/.test(name)); // it has the bytes
      if (!indicator || isBarcode || NATIONAL.test(charset)) return tokens;
      const toCodes = (text) =>
        Array.from(new TextEncoder().encode(text), (byte) => indicator + byte.toString(16).padStart(2, '0')).join('');
      const data = tokens.findLast(({ name }) => name === '^FD' || name === '^FV');
      if (!data || !/[^\0-\x7f]/.test(decodeHex(data.text, indicator, charset))) return tokens;
      const text = `^CI28${changeCodes(data.text, indicator, charset, (character) => toCodes(character.text))}`;
      // Labelize looks at ^CI when the field ends
      return [...tokens.map((token) => (token === data ? { text } : token)), { text: `^CI${charset}` }];
    })
    .map(({ text }) => text)
    .join('');
}

module.exports = { toUtf8 };
