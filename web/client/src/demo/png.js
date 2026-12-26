// Replaces pngjs in the online demo. Its own version for browsers contains copies of many other packages.
import read from '@core/node_modules/pngjs/lib/parser-sync.js';

export const PNG = { sync: { read: (data) => read(data, {}) } };
