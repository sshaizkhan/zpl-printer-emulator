const isEdge = (character) => character === undefined || /[\^~,\n]/.test(character);

/**
 * What changed between two versions of ZPL, as whole parameters or commands: from start to end in the
 * new version, and to oldEnd in the old one.
 */
export function changedPart(before, after) {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  const countSame = () => {
    let same = 0;
    while (same < shortest - start && before.at(-1 - same) === after.at(-1 - same)) same++;
    return same;
  };

  // Back to the beginning of the parameter or command, also if only its end was removed
  const removed = start === after.length - countSame();
  while (start > 0 && !isEdge(after[start - 1]) && (removed || !isEdge(after[start]))) start--;
  if (/[\^~]/.test(after[start - 1])) start--;
  let same = countSame(); // characters at the end
  while (same > 0 && !isEdge(after.at(-same))) same--;
  return { start, end: after.length - same, oldEnd: before.length - same };
}
