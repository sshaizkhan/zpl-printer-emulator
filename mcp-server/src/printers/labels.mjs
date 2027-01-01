import { readLabel } from '../../../core/index.js';

/** What a scanner reads from a label of log.mjs. It is only read once. */
export const readBarcodes = (label) => (label.read ??= readLabel(label.image, label.fields));
