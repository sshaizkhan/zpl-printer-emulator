const { MAX_COPIES } = require('./copies');
const { isDefaults } = require('./label-defaults');
const { PrinterFiles } = require('./printer-files');

const DELAY_MS = 200; // so that a long queue is not written again for each label

const isWhole = (value, min, max = Infinity) => Number.isInteger(value) && value >= min && value <= max;
const isDots = (value) => value === null || isWhole(value, 1);

/** Whether a label is complete enough to be printed, whoever has written it. */
const isLabel = (label) =>
  Array.isArray(label?.parts) &&
  label.parts.length > 0 &&
  label.parts.every((part) => typeof part === 'string') &&
  isWhole(label.copies, 1, MAX_COPIES) &&
  isWhole(label.printed, 0, label.copies - 1) &&
  isWhole(label.pauseEvery, 0) &&
  isWhole(label.perSerial, 1) &&
  isDots(label.media?.printWidth) &&
  isDots(label.media?.length) &&
  isDefaults(label.media.defaults ?? {}); // labels of an older version have none

/** Keeps the labels that wait until a printer prints again: waitingLabels of a VirtualPrinter. */
class WaitingLabels extends PrinterFiles {
  constructor(folder) {
    super(folder, { what: 'waiting labels', delay: DELAY_MS });
  }

  // Many labels can use the same font, which can have megabytes, so the file has each text once
  pack(waiting) {
    const texts = new Map();
    const indexOf = (text) => {
      if (!texts.has(text)) texts.set(text, texts.size);
      return texts.get(text);
    };
    const labels = waiting.map(({ parts, ...label }) => ({ ...label, parts: parts.map(indexOf) }));
    return { texts: [...texts.keys()], labels };
  }

  unpack({ texts, labels }) {
    return labels
      .filter((label) => Array.isArray(label?.parts))
      .map((label) => ({ ...label, parts: label.parts.map((index) => texts[index]) }))
      .filter(isLabel);
  }
}

module.exports = { WaitingLabels, isDots, isLabel, isWhole };
