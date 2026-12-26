/** Copies of a label: how many ^PQ asks for, and the serial number (^SN) on each. */
const MAX_COPIES = 1000; // ^PQ allows 99,999,999, most likely by mistake

/**
 * - copies: labels to print
 * - pauseEvery: the printer pauses after so many of them, 0 for never
 * - perSerial: labels with the same serial number
 */
function printQuantity(zpl) {
  const [, parameters = ''] = [...zpl.matchAll(/\^PQ([^^~]*)/gi)].at(-1) ?? [];
  const [copies, pause, replicates, override] = parameters.split(',').map((value) => value.trim());
  const number = (value) => Math.max(parseInt(value, 10) || 0, 0);
  const requested = number(copies) || 1;
  return {
    requested,
    copies: Math.min(requested, MAX_COPIES),
    pauseEvery: override?.toUpperCase() === 'Y' ? 0 : number(pause),
    perSerial: number(replicates) || 1,
  };
}

/** The label after its serial numbers have advanced so many times. */
function advanceSerials(zpl, times) {
  if (times === 0) return zpl;
  return zpl.replace(/(\^SN)([^,^~]*)([^^~]*)/gi, (_, command, value, parameters) => {
    const step = /^,\s*([+-]?\d+)/.exec(parameters)?.[1] ?? '1';
    // The last digits count. They keep their length, so 99 is followed by 00.
    const next = (value || '1').replace(/\d+(?=\D*$)/, (digits) => {
      const size = 10n ** BigInt(digits.length);
      const sum = (BigInt(digits) + BigInt(step) * BigInt(times)) % size;
      return String((sum + size) % size).padStart(digits.length, '0');
    });
    return command + next + parameters;
  });
}

module.exports = { MAX_COPIES, printQuantity, advanceSerials };
