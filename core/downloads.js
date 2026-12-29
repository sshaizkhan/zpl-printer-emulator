/**
 * The data of ~DG, ~DU and ~DY, which store graphics and fonts. Its header tells how many bytes there are, so it is known
 * whether all of them have arrived.
 */
const HEADERS = { G: 2, U: 1, Y: 4 }; // parameters between the path and the data
const SIZES = { G: 0, U: 0, Y: 2 }; // which of them is the number of bytes
const ROWS = { G: 1, Y: 3 }; // and which the bytes of each row
const ENCODED = /^\s*:[BZ]64:[^:]*:[0-9A-F]{4}/i; // ends with a checksum

// How many hexadecimal digits the data has. G to z repeat the next one, and three characters stand for the rest of a row
function countDigits(data, rowLength) {
  let digits = 0;
  let repeat = 0;
  for (let i = 0; i < data.length; i++) {
    const code = data.charCodeAt(i);
    if (code <= 32) continue;
    if (code >= 71 && code <= 89) repeat += code - 70;
    else if (code >= 103 && code <= 122) repeat += (code - 102) * 20;
    else {
      const isDigit = (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
      if (isDigit) digits += repeat || 1;
      else if (',:!'.includes(data[i])) digits += rowLength - (digits % rowLength);
      repeat = 0;
    }
  }
  return digits;
}

/** kind: G, U or Y. parameters: what follows the path. Returns { values, data, size }, or null without a whole header. */
function readDownload(kind, parameters) {
  const values = parameters.split(',');
  const count = HEADERS[kind];
  if (values.length <= count) return null;
  return { values, data: values.slice(count).join(','), size: parseInt(values[SIZES[kind]], 10) || 0 };
}

/** Whether all the bytes that the header tells are there. */
function isComplete(kind, parameters) {
  const { values, data, size } = readDownload(kind, parameters) ?? {};
  if (!values) return false;
  if (/^\s*:[BZ]64/i.test(data)) return ENCODED.test(data);
  const rowLength = 2 * parseInt(values[ROWS[kind]], 10) || 2;
  return countDigits(data, rowLength) >= 2 * size;
}

module.exports = { isComplete, readDownload };
