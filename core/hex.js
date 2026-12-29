/** The codes of ^FH: _41 is the byte 0x41. */

const escape = (character) => character.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

/** The character that starts a code in the field of these tokens, or null without ^FH. */
function indicatorOf(tokens) {
  const hex = tokens.findLast(({ name }) => name === '^FH');
  return hex ? hex.parameters.trim()[0] || '_' : null;
}

/** Data with characters instead of codes. Consecutive bytes can form one UTF-8 character. */
function decodeHex(data, indicator) {
  const mark = escape(indicator);
  return data.replace(new RegExp(`(?:${mark}[0-9a-f]{2})+`, 'gi'), (codes) =>
    Buffer.from(
      codes.match(new RegExp(`${mark}[0-9a-f]{2}`, 'gi')).map((code) => parseInt(code.slice(-2), 16))
    ).toString('utf8')
  );
}

/** The characters of data. Those that are not a digit or letter stay as codes, such as _2C, or _C3_A9 in UTF-8. */
function splitCharacters(data, indicator) {
  if (!indicator) return [...data];
  const mark = escape(indicator);
  const character = `${mark}[C-F][0-9A-F](?:${mark}[89AB][0-9A-F])+|${mark}[0-9A-F]{2}|.`;
  return (data.match(new RegExp(character, 'giu')) ?? []).map((written) => {
    const decoded = decodeHex(written, indicator);
    return /^[0-9A-Z]$/i.test(decoded) ? decoded : written;
  });
}

module.exports = { decodeHex, indicatorOf, splitCharacters };
