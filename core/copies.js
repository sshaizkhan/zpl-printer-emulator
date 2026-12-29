/** Copies of a label: how many ^PQ asks for, and the serial numbers (^SN, ^SF) on each. */
const { indicatorOf, splitCharacters } = require('./hex');
const { advanceSerial } = require('./serial');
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

function advanceMaskedField(tokens, times) {
  const serial = tokens.findLast(({ name }) => name === '^SF');
  if (!serial?.parameters) return tokens;
  const [mask, increment = ''] = serial.parameters.split(',').map((value) => value.trim());
  const data = tokens.find(({ code }) => code === 'FD' || code === 'FV');
  if (!data) return tokens;
  const characters = splitCharacters(data.parameters.replace(/[\r\n]/g, ''), indicatorOf(tokens));
  const text = data.text.slice(0, 3) + advanceMasked(characters, mask, increment, times);
  return tokens.map((token) => (token === data ? { ...token, text } : token));
}

/** The label after its serial numbers have advanced so many times. */
function advanceSerials(zpl, times) {
  if (times === 0 || !/\^S[FN]/i.test(zpl)) return zpl;
  const advanced = groupFields(tokenize(zpl)).flatMap((tokens) =>
    advanceMaskedField(tokens, times).map(({ name, text, parameters }) =>
      name === '^SN' ? text.slice(0, 3) + advanceSerial(parameters, indicatorOf(tokens), times) : text
    )
  );
  return advanced.join('');
}

module.exports = { MAX_COPIES, printQuantity, advanceSerials, serialCharacters };
