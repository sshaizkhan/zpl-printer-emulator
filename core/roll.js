/** The labels on the roll that a person's new printer starts with. For programs, it is endless, see defaults.js. */
const LABELS_PER_ROLL = 500;

// In mm, like a common roll for desktop printers
const PAPER_THICKNESS = 0.15; // of a label with its liner
const CORE_RADIUS = 20;
const MAX_RADIUS = 63.5; // 5 inches across, which 500 labels of 6 inches fill

/**
 * The outer radius of a roll in mm. The side of the wound paper has the same area as the edge of the unwound one.
 * size and left: the labels on it when it is full, and now. left is null for an endless one, which is always full.
 * length: of a label, in inches. A roll that does not fit into the printer gets thinner paper, until it fits.
 */
function rollRadius({ size, left, length }) {
  if (left === null || left === undefined) return MAX_RADIUS;
  const most = MAX_RADIUS ** 2 - CORE_RADIUS ** 2;
  const areaOf = (labels) => (labels * length * 25.4 * PAPER_THICKNESS) / Math.PI;
  const paper = areaOf(Math.max(left, 0)) * Math.min(1, most / areaOf(Math.max(size, left, 1)));
  return Math.sqrt(CORE_RADIUS ** 2 + paper);
}

module.exports = { CORE_RADIUS, LABELS_PER_ROLL, MAX_RADIUS, rollRadius };
