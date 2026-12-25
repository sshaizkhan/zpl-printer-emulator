// flags.json lists the simulated faults, with the labels that the web and desktop settings show.
// bit is the flag's position in the ~HQES reply. A fault with "holds" stops the printer.
const { status, errors, warnings } = require('./flags.json');

const REASONS = new Map([...status, ...errors].filter(({ holds }) => holds).map(({ key, holds }) => [key, holds]));

// Settings come from forms, localStorage and JSON, so flags may be strings
const isTruthy = (value) => [1, '1', true, 'true'].includes(value);

// The active settings that stop the printer, e.g. ['zplPaperOut']
const heldBy = (configs) => [...REASONS.keys()].filter((key) => isTruthy(configs[key]));

// The same as text, e.g. 'paper out, head open'
const describeFaults = (keys) => [...new Set(keys.map((key) => REASONS.get(key)))].join(', ');

// The lines of the ~HQES reply: 1 if there is any error or warning, then the flags in hexadecimal
function errorStatus(configs) {
  const line = (label, flags) => {
    const active = flags.filter(({ key, bit }) => bit !== undefined && isTruthy(configs[key]));
    const mask = active.reduce((sum, { bit }) => sum + 2 ** bit, 0);
    return `${label.padEnd(16)}${mask ? 1 : 0} 00000000 ${mask.toString(16).toUpperCase().padStart(8, '0')}`;
  };
  return ['PRINTER STATUS', line('ERRORS:', [...errors, ...status]), line('WARNINGS:', warnings)];
}

module.exports = { isTruthy, heldBy, describeFaults, errorStatus };
