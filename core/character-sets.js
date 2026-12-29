/** What a printer prints for the bytes of a text, which depends on its character set (^CI). */
const { UTF_8, characterOf, indicatorOf, readCodes, splitCodes } = require('./hex');
const { groupFields, tokenize } = require('./tokens');

// ^CI0 to ^CI12 print other characters for these
const REPLACED = [...'#@[\\]^`{|}~'];
const REPLACEMENTS = [
  '# @ [ ¢ ] ^ ` { | } ~',
  '# @ ⅓ ¢ ⅔ ^ ` ¼ ½ ¾ ~',
  '£ @ [ ¢ ] ^ ` { | } ~',
  'ƒ § [ IJ ] ^ ` { ij } ~',
  '# @ Æ Ø Å ^ ` æ ø å ~',
  'Ü É Ä Ö Å Ü é ä ö å ü',
  '# § Ä Ö Ü ^ ` ä ö ü ß',
  '£ à [ ç ] ^ ` é | ù è',
  '# à â ç ê î ô é ù è û',
  '£ § [ ç é ^ ù à ò è ì',
  '# § ¡ Ñ ¿ ^ ` { ñ ç ~',
  '£ É Ä Ö Ü ^ ä ë ï ö ü',
  '# @ [ ¥ ] ^ ` { | } ~',
].map((characters) => new Map(characters.split(' ').map((character, i) => [REPLACED[i], character])));

const NO_CHARACTER = '\ufffd'; // stands for bytes that were not UTF-8, which are lost
const ASCII = /^[\0-\x7f]*$/;
const encoder = new TextEncoder();
const isBarcode = (tokens) => tokens.some(({ name }) => /^\^B[^Y]$/.test(name ?? ''));
const dataOf = (tokens) => tokens.findLast(({ name }) => name === '^FD' || name === '^FV');
const readCharset = (parameters) => parseInt(parameters) || 0;

/**
 * The characters of the data of a text: [{ text, written, meant }], before ^CI0 to ^CI12 replace some. written is how the
 * ZPL has it, and meant is the character of UTF-8 that is printed as others, if it is one. tokens are those of the field.
 */
function readText(data, tokens, charset) {
  return splitCodes(data, indicatorOf(tokens)).flatMap(({ codes, text }) => {
    if (codes) {
      const printed = readCodes(codes, charset);
      const characters = charset === UTF_8 ? printed : readCodes(codes, charset, { isUtf8: true });
      const meant = characters.length < printed.length && characters.find(({ written }) => written.length > 3).text;
      return printed.map((character) => ({ ...character, meant }));
    }
    if (charset === UTF_8 || ASCII.test(text) || text === NO_CHARACTER) return { text, written: text };
    const printed = Array.from(encoder.encode(text), (byte) => characterOf(byte, charset)).join('');
    return { text: printed, written: text, meant: text };
  });
}

/** The data of a text, see readText(). */
const printText = (data, tokens, charset) =>
  readText(data, tokens, charset)
    .map(({ text }) => text)
    .join('');

/**
 * The characters of a text with those that a ^CI replaces, as { text, written }. In a text block, some \\ start a code
 * that is read later, such as \\&. Two of them are one character in ^FB.
 */
function replaceCharacters(characters, tokens, replacements = new Map()) {
  const [hasCodes, hasBreaks] = ['^FB', '^TB'].map((block) => tokens.some(({ name }) => name === block));
  const replaced = [];
  for (let i = 0; i < characters.length; i++) {
    const { text, written } = characters[i];
    const next = characters[i + 1]?.text;
    const isCode = text === '\\' && (hasCodes ? next !== '\\' : hasBreaks && next === '&');
    const replacement = isCode ? undefined : replacements.get(text);
    if (replacement === undefined || replacement === text) {
      replaced.push({ text, written });
      continue;
    }
    replaced.push({ text: replacement, written: replacement });
    if (hasCodes && text === '\\') i++;
  }
  return replaced;
}

/** Writes the texts as UTF-8 with ^CI28, because Labelize reads few other characters as a printer does. */
function toUtf8(zpl) {
  if (!/\^(?:FH|CI)|[^\0-\x7f]/i.test(zpl)) return zpl;
  let charset = 0;
  let command = '^CI0';
  return groupFields(tokenize(zpl))
    .flatMap((tokens) => {
      const characterSet = tokens.findLast(({ name }) => name === '^CI');
      if (characterSet) {
        charset = readCharset(characterSet.parameters);
        command = characterSet.text.trim();
      }
      const data = dataOf(tokens);
      if (!data || charset === UTF_8 || isBarcode(tokens)) return tokens; // a barcode has the bytes
      const text = readText(data.parameters, tokens, charset);
      const characters = replaceCharacters(text, tokens, REPLACEMENTS[charset]);
      if (characters.every(({ text }) => ASCII.test(text))) return tokens;
      const written = characters.map((character) => (ASCII.test(character.text) ? character.written : character.text));
      const utf8 = `^CI${UTF_8}${data.name}${written.join('')}`;
      // Labelize looks at ^CI when the field ends
      return [...tokens.map((token) => (token === data ? { text: utf8 } : token)), { text: command }];
    })
    .map(({ text }) => text)
    .join('');
}

const adviseUtf8 = (meant, printed) =>
  `"${meant}" is printed as "${printed}". Put ^CI${UTF_8} before it to print it as UTF-8`;

/** What to tell about a field with UTF-8 that is printed as other characters, or null. */
function findMisread(data, tokens, charset) {
  if (isBarcode(tokens)) return null;
  const { meant } = readText(data, tokens, charset).find((character) => character.meant) ?? {};
  if (!meant) return null;
  return adviseUtf8(meant, Array.from(encoder.encode(meant), (byte) => characterOf(byte, charset)).join(''));
}

/** The first field of a label with such a text, as { command, message }, or null. */
function findMisreadText(zpl) {
  if (ASCII.test(zpl) && !/\^FH/i.test(zpl)) return null;
  let charset = 0;
  for (const tokens of groupFields(tokenize(zpl))) {
    const characterSet = tokens.findLast(({ name }) => name === '^CI');
    if (characterSet) charset = readCharset(characterSet.parameters);
    const data = dataOf(tokens) ?? tokens.findLast(({ name }) => name === '^SN');
    const message = data && findMisread(data.parameters, tokens, charset);
    if (message) return { command: data.name, message };
  }
  return null;
}

module.exports = { findMisread, findMisreadText, isBarcode, printText, readCharset, toUtf8 };
