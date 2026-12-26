/** Splits ZPL into its commands, and the commands into fields. */
const { isKnown } = require('./commands');

// Zebra's drivers send this before a label. It sets the usual prefixes.
const DRIVER_PREFIX = 'CT~~CD,~CC\\^~CT~';
const TOKENS = new RegExp(
  [
    DRIVER_PREFIX,
    '[\\^~]C[CDT][^\\r\\n]?', // a new prefix can be ^ or ~ too
    '\\^F[DVX][^^]*', // data and comments may contain a tilde
    '[\\^~][^^~]*',
    '[^^~]+',
  ].join('|'),
  'gi'
);
const NAME = /^[\^~](A@|A|[A-Z][A-Z0-9])/i;
const CONTENT = /^(?:F[DVN]|SN|G[BCDEFS]|XG|IM|IL|XF)$/; // makes a field print something

/**
 * Each token is { text, start, end }, where text ends without line breaks and start and end are offsets.
 * A command also has:
 * - name: "^FO", or "^" when no command follows
 * - code: "FO", null when no command follows
 * - parameters: the text after the name, without line breaks
 */
function tokenize(zpl) {
  const tokens = [];
  TOKENS.lastIndex = 0;
  for (let match = TOKENS.exec(zpl); match; match = TOKENS.exec(zpl)) {
    let [text] = match;
    const start = match.index;
    // Binary images can contain anything, their length is given
    const [header, bytes] = /^\^GF[BC],(\d+),[^,]*,[^,]*,/i.exec(text) ?? [];
    if (header) {
      text = zpl.slice(start, start + header.length + Number(bytes));
      TOKENS.lastIndex = start + text.length;
    }
    const token = { text: text.trimEnd(), start, end: start + text.trimEnd().length };
    if (/^[\^~]/.test(text)) {
      const code = NAME.exec(text)?.[1].toUpperCase() ?? null;
      token.code = code;
      token.name = text[0] + (code ?? '');
      token.parameters = text.slice(token.name.length).replace(/[\r\n]/g, '');
    } else if (new RegExp(`^${DRIVER_PREFIX}$`, 'i').test(text)) continue;
    tokens.push(token);
  }
  return tokens;
}

/**
 * Group the commands of a label into fields. ^FS ends a field, and so does the next ^FO or ^FT
 * after something to print, as on a printer. Each is { tokens, hasContent, closed }.
 */
function groupFields(tokens) {
  const newField = () => ({ tokens: [], hasContent: false, closed: false });
  const fields = [newField()];
  for (const token of tokens) {
    if (!isKnown(token) || token.code === 'XA' || token.code === 'XZ') continue;
    if (/^F[OT]$/.test(token.code) && fields.at(-1).hasContent) fields.push(newField());
    const field = fields.at(-1);
    field.tokens.push(token);
    field.hasContent ||= CONTENT.test(token.code);
    if (token.code === 'FS') {
      field.closed = true;
      fields.push(newField());
    }
  }
  return fields.filter((field) => field.tokens.length);
}

module.exports = { tokenize, groupFields };
