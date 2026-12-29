/** Copies of a label: how many ^PQ asks for, and the serial numbers (^SN, ^SF) on each. */
const { decodeHex } = require('./fields');
const { groupFields, tokenize } = require('./tokens');

const MAX_COPIES = 1000; // ^PQ allows 99,999,999, most likely by mistake

/**
 * - copies: labels to print
 * - pauseEvery: the printer pauses after so many of them, 0 for never
 * - perSerial: labels with the same serial number
 */
function printQuantity(zpl) {
  const [, parameters = ''] = [...zpl.matchAll(/\^PQ([^^~]*)/gi)].at(-1) ?? [];
  const [copies, pause, replicates, override] = parameters.split(',').map((value) => value.trim());
  const number = (value) => Math.max(parseInt(value, 10) || 0, 0);
  const requested = number(copies) || 1;
  return {
    requested,
    copies: Math.min(requested, MAX_COPIES),
    pauseEvery: override?.toUpperCase() === 'Y' ? 0 : number(pause),
    perSerial: number(replicates) || 1,
  };
}

/** The characters that a letter of a ^SF mask counts through, from 0 on. Empty for % and other characters. */
function serialCharacters(letter) {
  const digits = '0123456789';
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const characters = { d: digits, h: `${digits}abcdef`, o: '01234567', a: letters, n: digits + letters };
  const found = characters[letter.toLowerCase()] ?? '';
  return letter === letter.toLowerCase() ? found : found.toUpperCase();
}

/** ^SF: the mask and the increment belong to the last characters of the data. */
function advanceMasked(characters, mask, increment, times) {
  const result = [...characters];
  let carry = 0;
  for (let i = 1; i <= Math.min(mask.length, result.length); i++) {
    const counted = serialCharacters(mask.at(-i));
    const value = counted.indexOf(result.at(-i));
    if (value < 0) continue; // it stays, and the carry goes to the character before it
    const step = increment ? counted.indexOf(increment.at(-i) ?? '0') : Number(i === 1);
    const sum = value + Math.max(step, 0) * times + carry;
    result[result.length - i] = counted[sum % counted.length];
    carry = Math.floor(sum / counted.length);
  }
  return result.join('');
}

// The characters of field data. With ^FH, one can be written as _41, or as _C3_A9 in UTF-8.
function splitCharacters(data, indicator) {
  if (!indicator) return [...data];
  const mark = indicator.replace(/[\\^$.*+?()[\]{}|]/, '\\$&');
  const character = `${mark}[C-F][0-9A-F](?:${mark}[89AB][0-9A-F])+|${mark}[0-9A-F]{2}|.`;
  return (data.match(new RegExp(character, 'giu')) ?? []).map((written) => {
    const decoded = decodeHex(written, indicator);
    return /^[0-9A-Z]$/i.test(decoded) ? decoded : written;
  });
}

function advanceMaskedField(field, times) {
  const [, parameters] = /\^SF([^^~]*)/i.exec(field) ?? [];
  if (!parameters) return field;
  const [mask, increment = ''] = parameters.split(',').map((value) => value.trim());
  const [, hex] = /\^FH([^^~]*)/i.exec(field) ?? [];
  const indicator = hex === undefined ? null : hex.trim()[0] || '_';
  return field.replace(/(\^F[DV])([^^]*)/i, (_, command, data) => {
    const characters = splitCharacters(data.replace(/[\r\n]/g, ''), indicator);
    return command + advanceMasked(characters, mask, increment, times);
  });
}

/** Whether ^SN prints leading zeros. parameters: those after the value */
const hasLeadingZeros = (parameters) => parameters.split(',')[2]?.trim()[0]?.toUpperCase() === 'Y';

/** The label after its serial numbers have advanced so many times. */
function advanceSerials(zpl, times) {
  if (times === 0) return zpl;
  let advanced = zpl;
  if (/\^SF/i.test(zpl)) {
    const fields = groupFields(tokenize(zpl)).map((tokens) => tokens.map(({ text }) => text).join(''));
    advanced = fields.map((field) => advanceMaskedField(field, times)).join('');
  }
  return advanced.replace(/(\^SN)([^,^~]*)([^^~]*)/gi, (_, command, value, parameters) => {
    const step = /^,\s*([+-]?\d+)/.exec(parameters)?.[1] ?? '1';
    // The last digits count, without leading zeros with the spaces before them. They keep their length, so 99 is
    // followed by 00.
    const number = hasLeadingZeros(parameters) ? /\d+(?=\D*$)/ : / *\d+(?=\D*$)/;
    const next = (value || '1').replace(number, (digits) => {
      const size = 10n ** BigInt(digits.length);
      const sum = (BigInt(digits) + BigInt(step) * BigInt(times)) % size;
      return String((sum + size) % size).padStart(digits.length, digits[0] === ' ' ? ' ' : '0');
    });
    return command + next + parameters;
  });
}

module.exports = { MAX_COPIES, printQuantity, advanceSerials, serialCharacters };
