/** Let the browser save a file. */
export function download(blob, name, extension) {
  const url = URL.createObjectURL(blob);
  const fileName = `${(name || 'label').trim().replace(/[^\p{L}\p{N}._-]+/gu, '-')}.${extension}`;
  Object.assign(document.createElement('a'), { href: url, download: fileName }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Read a text. Excel saves CSV in the character set of Windows, unless told otherwise. */
export async function readText(file) {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
