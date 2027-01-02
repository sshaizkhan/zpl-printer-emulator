/** The fields of GS1 data, as [[identifier, value]]. A scanner divides the data by these lengths, and by separators. */

// How many digits a GS1 identifier has, by its first two
const AI_LENGTHS = [
  [2, /^(?:0[0-3]|1\d|2[0-2]|30|37|9\d)/],
  [3, /^(?:2[3-5]|4[0-2]|71)/],
  [4, /^(?:3[1-69]|43|7[02]|8[0-2])/],
];
// How many digits follow an identifier with a fixed length. No separator ends them, so others would move all after them
const VALUE_LENGTHS = [
  [18, /^00/],
  [14, /^0[1-3]/],
  [6, /^(?:1[1-9]|3[1-6])/],
  [2, /^20/],
  [13, /^41/],
];
const lengthIn = (lengths, text) => lengths.find(([, pattern]) => pattern.test(text))?.[0];

/** How many digits the value of an identifier has, or undefined if a separator ends it */
const fixedLength = (ai) => lengthIn(VALUE_LENGTHS, ai);

/** Throws if a scanner would divide the data into other fields. */
function checkGs1(parts) {
  for (const [ai, value] of parts) {
    if (lengthIn(AI_LENGTHS, ai) !== ai.length) throw new Error(`(${ai}) is no identifier of GS1`);
    const length = fixedLength(ai);
    if (length && (value.length !== length || /\D/.test(value))) {
      throw new Error(`(${ai}) needs ${length} digits, not ${value}`);
    }
  }
}

const writeGs1 = (parts) => parts.map(([ai, value]) => `(${ai})${value}`).join('');

/** The data of a scanned GS1 code with its identifiers in brackets, as a scanner divides it */
function divideGs1(scanned) {
  const parts = [];
  for (let rest = scanned; rest;) {
    const ai = rest.slice(0, lengthIn(AI_LENGTHS, rest) ?? 2);
    const length = fixedLength(ai);
    const [value] = length ? [rest.slice(ai.length, ai.length + length)] : rest.slice(ai.length).split('\x1d', 1);
    parts.push([ai, value]);
    rest = rest.slice(ai.length + value.length).replace(/^\x1d/, '');
  }
  return writeGs1(parts);
}

module.exports = { checkGs1, divideGs1, fixedLength, writeGs1 };
