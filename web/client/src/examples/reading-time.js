/** How long a step stays on the screen, in ms: long enough to read it, and to look at the label. */
export const readingTime = ({ say, printsLabels }) => Math.max(printsLabels ? 4000 : 3200, 1200 + say.length * 50);
