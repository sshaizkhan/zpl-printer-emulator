import { defaults } from '../../../../core';

const forget = () => {};

/** Replaces web/server/config-store.js. It keeps nothing, so every visit starts with a new printer. */
export default {
  defaults,
  load: () => [{ id: 'printer-1', name: 'Printer 1', ...defaults }],
  save: forget,
  files: { load: () => [], save: forget, remove: forget },
};
