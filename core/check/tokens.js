/** The commands and fields of ZPL as the check reports them. */
const tokens = require('../tokens');
const { isKnown } = require('./commands');

const DRIVER_PREFIX = /^CT~~CD,~CC\^~CT~$/i;

/** The tokens without spaces and line breaks at their ends, and without line breaks in their parameters. */
function tokenize(zpl) {
  const found = tokens.tokenize(zpl).filter(({ name, text }) => name || !DRIVER_PREFIX.test(text));
  for (const token of found) {
    token.text = token.text.trimEnd();
    token.end = token.start + token.text.length;
    token.parameters = token.parameters.replace(/[\r\n]/g, '');
  }
  return found;
}

/** The fields of a label, without commands that do not exist: [{ tokens, hasContent, closed }] */
const groupFields = (label) =>
  tokens
    .groupFields(label.filter((token) => isKnown(token) && token.code !== 'XA' && token.code !== 'XZ'))
    .map((field) => ({
      tokens: field,
      hasContent: field.some(({ code }) => tokens.CONTENT.test(code)),
      closed: field.at(-1).code === 'FS',
    }));

module.exports = { tokenize, groupFields };
