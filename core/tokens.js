/**
 * Splits ZPL into its commands, and the commands into fields. It only knows the usual prefixes, see prefixes.js. It must
 * not require other files, because the web client imports it too.
 */
const TOKENS = new RegExp(
  [
    'CT~~CD,~CC\\^~CT~', // Zebra's drivers send this before a label. It sets the usual prefixes.
    '[\\^~]C[CDT][^\\r\\n]?', // a new prefix can be ^ or ~ too
    '[\\^~][^^~]*',
    '[^^~]+',
  ].join('|'),
  'gi'
);
const NAME = /^[\^~](A@|A|[A-Z][A-Z0-9])/i;
const NO_COMMAND = /^~(?:A@?|[BFGILMOXZ].|C[FIVW]|P[AFOQW]|S[EFNX]|T[BO])$/; // what is in a label only starts with ^
const BINARY = /^\^GF[BC],(\d+),[^,]*,[^,]*,/i; // gives the number of bytes, which can be anything

/** Makes a field print something. */
const CONTENT = /^(?:F[DVN]|SN|G[BCDEFS]|XG|IM|IL|XF)$/;
/** Settings that also count for the fields after them. */
const SETUP = /^(?:BY|CF|CI|CW|FE|FW|LH|LR|MU|PA)$/;

// A token of the expression above, with binary data and without the start of the drivers' commands
function complete(zpl, start, text) {
  const [header, bytes] = BINARY.exec(text) ?? [];
  if (header) {
    // Binary data that was read as UTF-8 has fewer characters than bytes, so its length only counts if a command or
    // nothing follows
    const end = start + header.length + Number(bytes);
    if (end <= zpl.length && /^\s*(?:[\^~]|$)/.test(zpl.slice(end, end + 10))) return zpl.slice(start, end);
  }
  const isDriver = text.endsWith('CT') && zpl.startsWith('~~CD,~CC^~CT~', start + text.length);
  return isDriver ? text.slice(0, -2) : text;
}

/**
 * Every character of the ZPL belongs to one token: { text, start, end, code, name, parameters }.
 * - code: "FO" for ^fo10,20, or null when it is no command. That of ~fo10,20 is null too
 * - name: "^FO", "^" when no command follows, or null for text that belongs to no command
 * - parameters: the text after the name
 */
function tokenize(zpl) {
  const tokens = [];
  TOKENS.lastIndex = 0;
  for (let match = TOKENS.exec(zpl); match; match = TOKENS.exec(zpl)) {
    const start = match.index;
    const text = complete(zpl, start, match[0]);
    const end = start + text.length;
    TOKENS.lastIndex = end;
    const letters = NAME.exec(text)?.[1].toUpperCase() ?? null;
    const name = letters || /^[\^~]/.test(text) ? text[0] + (letters ?? '') : null;
    const code = NO_COMMAND.test(name) ? null : letters;
    tokens.push({ text, start, end, code, name, parameters: text.slice(name?.length ?? 0) });
  }
  return tokens;
}

/**
 * Group tokens into fields: [[token]]. ^FS ends a field, and so does the next ^FO or ^FT after something to print, as on
 * a printer. ^XA is on its own, and ^XZ starts a group.
 */
function groupFields(tokens) {
  const groups = [[]];
  let hasContent = false;
  const startGroup = () => {
    groups.push([]);
    hasContent = false;
  };
  for (const token of tokens) {
    const { name, code } = token;
    if (name === '^XA' || name === '^XZ' || (hasContent && (name === '^FO' || name === '^FT'))) startGroup();
    groups.at(-1).push(token);
    hasContent ||= name?.[0] === '^' && CONTENT.test(code);
    if (name === '^FS' || name === '^XA') startGroup();
  }
  return groups.filter((group) => group.length);
}

module.exports = { CONTENT, SETUP, groupFields, tokenize };
