// flags.json lists the simulated faults, with the labels that the web interface shows.
// bit is the flag's position in the ~HQES reply. A fault with "holds" stops the printer.
const { status, errors, warnings } = require('./flags.json');

const REASONS = new Map([...status, ...errors].filter(({ holds }) => holds).map(({ key, holds }) => [key, holds]));
// What stops the printer and is no fault that can be set
const OTHER_REASONS = { labelsLeft: 'paper out', labelNotTaken: 'label not taken', noStartSignal: 'no start signal' };

// Settings come from forms, localStorage and JSON, so flags may be strings
const isTruthy = (value) => [1, '1', true, 'true'].includes(value);

/** Whether all labels of the roll are printed. An endless one has null. */
const isRollEmpty = ({ labelsLeft }) => labelsLeft !== null && labelsLeft !== undefined && Number(labelsLeft) <= 0;

// The active settings that stop the printer, e.g. ['zplPaperOut']
const heldBy = (configs) => [
  ...[...REASONS.keys()].filter((key) => isTruthy(configs[key])),
  ...(isRollEmpty(configs) ? ['labelsLeft'] : []),
];

// The same as text, e.g. ['paper out', 'head open']
const reasonsOf = (keys) => [...new Set(keys.map((key) => OTHER_REASONS[key] ?? REASONS.get(key)))];
const describeFaults = (keys) => reasonsOf(keys).join(', ');

// The lines of the ~HQES reply: 1 if there is any error or warning, then the flags in hexadecimal
function errorStatus(configs) {
  const line = (label, flags) => {
    const isActive = (key) => isTruthy(configs[key]) || (key === 'hqesMediaOut' && isRollEmpty(configs));
    const active = flags.filter(({ key, bit }) => bit !== undefined && isActive(key));
    const mask = active.reduce((sum, { bit }) => sum + 2 ** bit, 0);
    return `${label.padEnd(16)}${mask ? 1 : 0} 00000000 ${mask.toString(16).toUpperCase().padStart(8, '0')}`;
  };
  return ['PRINTER STATUS', line('ERRORS:', [...errors, ...status]), line('WARNINGS:', warnings)];
}

module.exports = { isRollEmpty, isTruthy, heldBy, reasonsOf, describeFaults, errorStatus };
