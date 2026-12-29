import { defaults } from '../../../../core';
import { LABELS_PER_ROLL } from '../../../../core/roll';

const forget = () => {};
const nothing = { load: () => [], save: forget, remove: forget, errorOf: forget };

/** Replaces web/server/config-store.js. It keeps nothing, so every visit starts with a new printer. */
export default {
  defaults,
  load: () => [
    { id: 'printer-1', name: 'Printer 1', ...defaults, rollSize: LABELS_PER_ROLL, labelsLeft: LABELS_PER_ROLL },
  ],
  save: forget,
  files: nothing,
  waiting: nothing,
};
