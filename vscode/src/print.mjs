/** Prints or checks ZPL on a new printer, so that a file gives the same labels each time. */
import core from '../../core/index.js';

const { VirtualPrinter, defaults } = core;

const newPrinter = (settings) => new VirtualPrinter({ ...defaults, ...settings });

export const check = (zpl, settings) => newPrinter(settings).check(zpl);

/**
 * Resolves to { labels, failed, errors, isCut, left }. A label is { number, image, copies, texts }: equal labels that
 * follow each other are one with several copies.
 * - failed: { number, message } of each label that could not be drawn
 * - errors: all messages, also those that are not about a label
 * - isCut: whether there are more than maxLabels different ones. left is how many copies are missing then
 */
export async function print(zpl, settings, maxLabels = 50) {
  const printer = newPrinter(settings);
  const labels = [];
  const failed = [];
  const errors = [];
  const notices = []; // less important than the errors
  let left = 0;
  let last = null; // the last label, if it could be drawn
  let lastFailed = null; // the number in the trace of the last one that could not
  const nextNumber = () => labels.length + failed.length + 1;
  printer.on('trace', ({ type, label, isPrinted, message, command }) => {
    if (type === 'command' && command === '^PQ') notices.push(message); // not all copies are printed
    if (type !== 'error') return;
    errors.push(message);
    if (label === undefined || isPrinted || label === lastFailed) return; // the last is another copy
    failed.push({ number: nextNumber(), message });
    [last, lastFailed] = [null, label];
  });
  printer.on('label', ({ fields, image }) => {
    if (last?.image.equals(image)) {
      last.copies++;
    } else if (labels.length < maxLabels) {
      last = { number: nextNumber(), image, copies: 1, texts: fields.map(({ data }) => data) };
      labels.push(last);
    } else {
      left = printer.status.waiting; // with this one
      printer.remove();
    }
  });
  await printer.receive(zpl);
  // ^PQ and ~PP can pause a printer until somebody presses its button, as here
  while (printer.configs.zplPrinterPaused && printer.status.waiting) {
    printer.configs.zplPrinterPaused = false;
    printer.update();
    await printer.printing;
  }
  return { labels, failed, errors: [...new Set([...errors, ...notices])], isCut: left > 0, left };
}
