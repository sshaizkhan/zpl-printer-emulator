/**
 * The labels that hang out of a printer. labels: the newest first. torn: the last one that was torn off, as
 * { id, timestamp }, or undefined. Copies can have the same time, so it only counts when that label is gone.
 */
export function hangingLabels(labels, torn) {
  if (!torn) return labels;
  const index = labels.findIndex(({ id }) => id === torn.id);
  return index < 0 ? labels.filter(({ timestamp }) => timestamp > torn.timestamp) : labels.slice(0, index);
}
