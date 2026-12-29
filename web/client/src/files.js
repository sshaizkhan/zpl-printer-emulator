/** Let the browser save a file. */
export function download(blob, name, extension) {
  const url = URL.createObjectURL(blob);
  const fileName = `${(name || 'label').trim().replace(/[^\p{L}\p{N}._-]+/gu, '-')}.${extension}`;
  Object.assign(document.createElement('a'), { href: url, download: fileName }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// UTF-16, or null. Without a byte order mark, the first letter shows it
function decodeUtf16(bytes) {
  const start = bytes.subarray(0, 2).join();
  if (start === '255,254' || /^[1-9]\d*,0$/.test(start)) return new TextDecoder('utf-16le').decode(bytes);
  if (start === '254,255' || /^0,[1-9]\d*$/.test(start)) return new TextDecoder('utf-16be').decode(bytes);
  return null;
}

/** Read a text. Excel saves CSV in the character set of Windows, and "Unicode Text" as UTF-16. */
export async function readText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const unicode = decodeUtf16(bytes);
  if (unicode !== null) return unicode;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const BINARY_IMAGE = /([^\w\s])GFB([^\w\s])(\d+)\2\d*\2\d+\2/gi; // with any prefix and separator
const BINARY_FILE = /([^\w\s])DY[^,^~]*,B,[^,]*,(\d+),[^,]*,/gi;
const COMPRESSED = /[^\w\s](?:GFC[^\w\s]\d|DY[^,^~]*,C,)/i;

const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join('');

/**
 * Read ZPL. Images and files in binary form are written as text, because an editor cannot keep them. Resolves to
 * { zpl, warning }, where warning tells what else than the file itself will be saved or sent, or is null.
 */
export async function readZpl(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Windows PowerShell and Notepad can save it so. Binary images cannot be in such a file
  const unicode = decodeUtf16(bytes);
  if (unicode !== null) {
    return { zpl: unicode, warning: 'is in UTF-16, but is saved and sent as UTF-8. A printer cannot read UTF-16.' };
  }
  const characters = new TextDecoder('windows-1252').decode(bytes); // one for each byte
  const parts = []; // bytes of text, and texts
  let from = 0;
  const found = [
    ...Array.from(characters.matchAll(BINARY_IMAGE), (match) => ({ match, count: Number(match[3]) })),
    ...Array.from(characters.matchAll(BINARY_FILE), (match) => ({ match, count: Number(match[2]) })),
  ].sort((a, b) => a.match.index - b.match.index);
  for (const { match, count } of found) {
    const start = match.index + match[0].length;
    // What looks like a command can also be a part of an image
    if (match.index < from || start + count > bytes.length) continue;
    const isImage = /^.GFB/i.test(match[0]);
    parts.push(bytes.subarray(from, match.index));
    parts.push(isImage ? match[0].replace(/B/i, 'A') : match[0].replace(/,B,/i, ',A,'));
    parts.push(toHex(bytes.subarray(start, start + count)));
    from = start + count;
  }
  const hasBinary = parts.length > 0;
  parts.push(bytes.subarray(from));

  const read = (decoder) => parts.map((part) => (typeof part === 'string' ? part : decoder.decode(part))).join('');
  let zpl;
  let isUtf8 = true;
  try {
    zpl = read(new TextDecoder('utf-8', { fatal: true }));
  } catch {
    isUtf8 = false;
    zpl = read(new TextDecoder('windows-1252'));
  }
  const warnings = [
    COMPRESSED.test(zpl) && 'has compressed binary data, which is damaged when you save or send it here.',
    hasBinary && 'has binary images or files. They are written as text here, which prints the same.',
    !isUtf8 && 'is not in UTF-8, but is saved and sent like that. A printer needs ^CI28 to read it.',
  ].filter(Boolean);
  return { zpl, warning: warnings.join(' It ') || null };
}
