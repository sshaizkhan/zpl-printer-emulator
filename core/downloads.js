/**
 * The data of ~DG, ~DU and ~DY, which store graphics and fonts. Its header tells how many bytes there are, so it is known
 * whether all of them have arrived.
 */
const HEADERS = { G: 2, U: 1, Y: 4 }; // parameters between the path and the data
const SIZES = { G: 0, U: 0, Y: 2 }; // which of them is the number of bytes
const ROWS = { G: 1, Y: 3 }; // and which the bytes of each row
const ENCODED = /^\s*:[BZ]64:[^:]*:[0-9A-F]{4}/i; // ends with a checksum

// Where the data has so many hexadecimal digits, or -1. G to z repeat the next one, and three characters stand for the
// rest of a row
function findDigits(data, rowLength, wanted) {
  let digits = 0;
  let repeat = 0;
  for (let i = 0; i < data.length && digits < wanted; i++) {
    const code = data.charCodeAt(i);
    if (code <= 32) continue;
    if (code >= 71 && code <= 89) repeat += code - 70;
    else if (code >= 103 && code <= 122) repeat += (code - 102) * 20;
    else {
      const isDigit = (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
      if (isDigit) digits += repeat || 1;
      else if (',:!'.includes(data[i])) digits += rowLength - (digits % rowLength);
      repeat = 0;
      if (digits >= wanted) return i + 1;
    }
  }
  return digits >= wanted ? 0 : -1;
}

/** kind: G, U or Y. parameters: what follows the path. Returns { values, data, size }, or null without a whole header. */
function readDownload(kind, parameters) {
  const values = parameters.split(',');
  const count = HEADERS[kind];
  if (values.length <= count) return null;
  return { values, data: values.slice(count).join(','), size: parseInt(values[SIZES[kind]], 10) || 0 };
}

// Where the bytes that the header tells end within the data, or -1 if some are missing
function findEnd(kind, { values, data, size }) {
  if (/^\s*:[BZ]64/i.test(data)) return ENCODED.exec(data)?.[0].length ?? -1;
  return findDigits(data, 2 * parseInt(values[ROWS[kind]], 10) || 2, 2 * size);
}

/** Whether all the bytes that the header tells are there. */
function isComplete(kind, parameters) {
  const download = readDownload(kind, parameters);
  return !!download && findEnd(kind, download) >= 0;
}

/** Parameters without what comes after the bytes that the header tells, such as the text that drivers send. */
function withoutRest(kind, parameters) {
  const download = readDownload(kind, parameters);
  const end = download ? findEnd(kind, download) : 0;
  return end > 0 ? parameters.slice(0, parameters.length - download.data.length + end) : parameters.trimEnd();
}

module.exports = { isComplete, readDownload, withoutRest };
