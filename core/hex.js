/** The codes of ^FH: _41 is the byte 0x41. */

const escape = (character) => character.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

/** The character that starts a code in the field of these tokens, or null without ^FH. */
function indicatorOf(tokens) {
  const hex = tokens.findLast(({ name }) => name === '^FH');
  return hex ? hex.parameters.trim()[0] || '_' : null;
}

// What the bytes 80 to FF are with ^CI0 to ^CI13, which is code page 850, and with others for one byte each
const CODE_PAGE_850 =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐' +
  '└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0';
const LAST_OF_850 = 13;
const LATIN = 27; // code page 1252, which some versions of Node.js decode wrongly
const FIRST_OF_1252 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ'; // 80 to 9F, and Latin-1 after them
const WINDOWS = { 31: 1250, 33: 1251, 34: 1253, 35: 1254, 36: 1255 };

/** The character of a byte that is not UTF-8. charset is the number of the ^CI that counts for it. */
function characterOf(byte, charset) {
  if (byte < 0x80) return String.fromCharCode(byte);
  if (Number(charset) <= LAST_OF_850) return CODE_PAGE_850[byte - 0x80];
  if (Number(charset) === LATIN) return FIRST_OF_1252[byte - 0x80] ?? String.fromCharCode(byte);
  if (WINDOWS[charset]) return new TextDecoder(`windows-${WINDOWS[charset]}`).decode(Uint8Array.of(byte));
  return String.fromCharCode(byte);
}

/**
 * The characters of codes that follow each other, and how each is written: [{ text, written }]. They are UTF-8 if all of
 * them are, and else one for each byte, see characterOf().
 */
function readCodes(codes, charset) {
  const bytes = Uint8Array.from(codes, (code) => parseInt(code.slice(1), 16));
  let characters;
  try {
    characters = [...new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)];
  } catch {
    return Array.from(bytes, (byte, i) => ({ text: characterOf(byte, charset), written: codes[i] }));
  }
  let from = 0;
  return characters.map((text) => {
    const start = from;
    from += new TextEncoder().encode(text).length;
    return { text, written: codes.slice(start, from).join('') };
  });
}

/** Data with something else for its codes: what write() returns for each of readCodes(). */
const changeCodes = (data, indicator, charset, write) =>
  data.replace(new RegExp(`(?:${escape(indicator)}[0-9a-f]{2})+`, 'giu'), (codes) =>
    readCodes(codes.match(/.{3}/gu), charset).map(write).join('')
  );

/** Data with characters instead of codes, see readCodes(). */
const decodeHex = (data, indicator, charset = '0') => changeCodes(data, indicator, charset, ({ text }) => text);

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

module.exports = { changeCodes, decodeHex, indicatorOf, readCodes, splitCharacters };
