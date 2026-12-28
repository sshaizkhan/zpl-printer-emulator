// The browser's version of core/faults.js, which is a CommonJS module and cannot be imported here
import { errors, status, warnings } from '@core/flags.json';

export { errors, status, warnings };

// The API accepts flags as strings too
export const isTruthy = (value) => [1, '1', true, 'true'].includes(value);

/** The lines of the ~HQES reply for these settings. */
export function errorStatus(settings) {
  const line = (label, flags) => {
    const isActive = (key) => isTruthy(settings[key]) || (key === 'hqesMediaOut' && settings.labelsLeft === 0);
    const active = flags.filter(({ key, bit }) => bit !== undefined && isActive(key));
    const mask = active.reduce((sum, { bit }) => sum + 2 ** bit, 0);
    return `${label.padEnd(16)}${mask ? 1 : 0} 00000000 ${mask.toString(16).toUpperCase().padStart(8, '0')}`;
  };
  return ['PRINTER STATUS', line('ERRORS:', [...errors, ...status]), line('WARNINGS:', warnings)];
}

/** How many faults and warnings are switched on. */
export const countFaults = (settings) =>
  [...status, ...errors, ...warnings].filter(({ key }) => isTruthy(settings[key])).length +
  [settings.tcpDelay > 0, isTruthy(settings.tcpNoReply), settings.tcpDropAfter > 0].filter(Boolean).length;
