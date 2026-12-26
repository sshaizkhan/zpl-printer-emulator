/** The lines of a reply, without the invisible bytes around them and without empty lines. */
export const replyLines = (reply) =>
  reply
    .replace(/[\x02\x03]/g, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());

/**
 * Where a part is in a line, as [start, end], or null if it is not there. at is a text, or [line, value]:
 * values are separated by commas, and -1 is the last word of the line.
 */
export function findPart(line, lineNumber, at) {
  if (typeof at === 'string') {
    const start = line.indexOf(at);
    return start < 0 ? null : [start, start + at.length];
  }
  if (at?.[0] !== lineNumber) return null;
  const [, index] = at;
  if (index < 0) return [line.lastIndexOf(' ') + 1, line.length];
  const values = line.split(',');
  if (index >= values.length) return null;
  const start = values.slice(0, index).join(',').length + (index > 0 ? 1 : 0);
  return [start, start + values[index].length];
}
