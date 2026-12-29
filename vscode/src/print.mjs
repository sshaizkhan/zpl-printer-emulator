/** Prints or checks ZPL on a new printer, so that a file gives the same labels each time. */
import core from '../../core/index.js';

const { VirtualPrinter, defaults, fields } = core;
export const MAX_LABELS = 50; // different ones

const newPrinter = (settings) => new VirtualPrinter({ ...defaults, ...settings });

export const check = (zpl, settings) => newPrinter(settings).check(zpl);

/**
 * Resolves to { labels, errors, isCut }. A label is { image, copies, texts }: equal labels that follow each other are
 * one with several copies. isCut tells that there are more than MAX_LABELS.
 */
export async function print(zpl, settings) {
  const printer = newPrinter(settings);
  const labels = [];
  const errors = [];
  let isCut = false;
  printer.on('render-error', ({ message }) => errors.push(message));
  printer.on('label', ({ zpl: label, image }) => {
    const last = labels.at(-1);
    if (last?.image.equals(image)) {
      last.copies++;
    } else if (labels.length < MAX_LABELS) {
      labels.push({ image, copies: 1, texts: fields(label).map(({ data }) => data) });
    } else {
      isCut = true;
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
  return { labels, errors: [...new Set(errors)], isCut };
}
