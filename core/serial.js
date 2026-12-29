/** Serial numbers (^SN, ^SF): their first value, and how it goes on. Codes of ^FH in them stay as they are. */
const { indicatorOf, splitCharacters } = require('./hex');
const { groupFields, tokenize } = require('./tokens');

const CODES = 0xe000; // the first of the characters that stand for codes. Unicode leaves them to programs like this one

// A value whose codes are one character each, and digits and letters are not written as codes: { text, restore(text) }
function hideCodes(value, indicator) {
  const codes = [];
  const text = splitCharacters(value, indicator)
    .map((character) =>
      [...character].length > 1 ? String.fromCharCode(CODES + codes.push(character) - 1) : character
    )
    .join('');
  const restore = (changed) =>
    codes.length ? changed.replace(/[\uE000-\uF8FF]/g, (code) => codes[code.charCodeAt(0) - CODES] ?? code) : changed;
  return { text, restore };
}

const hasLeadingZeros = (zeros = '') => zeros.trim()[0]?.toUpperCase() === 'Y';

/**
 * What ^SN prints: the value starts with 1, and only has leading zeros if the third parameter says so. indicator: the
 * character that starts a code, or null without ^FH.
 */
function firstSerial(parameters, indicator) {
  const [value, , zeros] = parameters.split(',');
  const { text, restore } = hideCodes(value || '1', indicator);
  if (hasLeadingZeros(zeros)) return restore(text);
  return restore(text.replace(/0+(?=\d+\D*$)/, (all, at) => (/\d$/.test(text.slice(0, at)) ? all : '')));
}

/** The parameters of ^SN after it has advanced so many times. */
function advanceSerial(parameters, indicator, times) {
  const [value, step = '', zeros] = parameters.split(',');
  const increment = /^\s*([+-]?\d+)/.exec(step)?.[1] ?? '1';
  // The last digits count, at most 12, without leading zeros with the spaces before them. They keep their length, so 99 is
  // followed by 00.
  const number = hasLeadingZeros(zeros) ? /\d{1,12}(?=\D*$)/ : / *\d{1,12}(?=\D*$)/;
  const { text, restore } = hideCodes(value || '1', indicator);
  const next = text.replace(number, (digits) => {
    const size = 10n ** BigInt(digits.length);
    const sum = (BigInt(digits) + BigInt(increment) * BigInt(times)) % size;
    return String((sum + size) % size).padStart(digits.length, digits[0] === ' ' ? ' ' : '0');
  });
  return restore(next) + parameters.slice(value.length);
}

/** Writes ^SN with codes or special characters as ^FD, because Labelize does not read them in ^SN as a printer does. */
function printSerials(zpl) {
  if (!/\^SN/i.test(zpl) || !/\^FH|[^\0-\x7f]/i.test(zpl)) return zpl;
  const fields = groupFields(tokenize(zpl)).flatMap((tokens) => {
    const indicator = indicatorOf(tokens);
    return tokens.map(({ name, text, parameters }) =>
      name === '^SN' && (indicator || /[^\0-\x7f]/.test(parameters)) ? `^FD${firstSerial(parameters, indicator)}` : text
    );
  });
  return fields.join('');
}

module.exports = { advanceSerial, firstSerial, printSerials };
