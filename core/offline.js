/**
 * Checks and prints ZPL for callers that only want an answer, such as the MCP server. Each call has a printer of its
 * own, which opens no port, saves nothing and is gone afterwards, so no call can see what another one has set, stored
 * or queued. It never asks a Labelary server. docs/mcp-contracts.md tells what is built on this.
 *
 * paper is { density, width, height, unit } as in defaults.js. What is left out has the value there.
 */
const { readPixels } = require('./compare');
const defaults = require('./defaults');
const { VirtualPrinter } = require('./printer');
const { fix: correct } = require('./fix');
const { completePositions, render } = require('./render');
const { parseSettings } = require('./settings');
const { inchesToDots, labelSize } = require('./units');

const PAPER = ['density', 'width', 'height', 'unit'];
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/;

/** The settings of a new printer. Other settings than the paper are refused. */
function settingsFor(paper = {}) {
  const other = Object.keys(paper).find((key) => !PAPER.includes(key));
  if (other) throw new Error(`There is no paper setting ${other}`);
  return { ...defaults, ...parseSettings(paper, defaults) };
}

/** What a clock on the wall shows, such as 2026-01-31T14:30:00, as render() needs it. It has no time zone. */
function readTime(time) {
  if (time === undefined) return undefined;
  const parsed = TIME.test(time) ? new Date(`${time}Z`) : null;
  // 30 February would be a day in March
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 19) !== time) {
    throw new Error(`time must be a date and time such as 2026-01-31T14:30:00, not ${JSON.stringify(time)}`);
  }
  return parsed.getTime();
}

/** The size of an image with these settings. */
function dotsOf(size) {
  const { width, height } = labelSize(size);
  return { width: inchesToDots(width, size.density), height: inchesToDots(height, size.density) };
}

/** A new printer that collects its errors. fault: a setting of defaults.js to turn on. beforeRender: see listLabels() */
function createPrinter(paper, { time, beforeRender, fault, waiting }) {
  const fixed = readTime(time);
  const settings = settingsFor(paper);
  if (fault) settings[fault] = true;
  const renderAt = async (zpl, size, { format, time: now, onOmitted }) => {
    beforeRender?.(dotsOf(size));
    return render(zpl, size, { format, time: fixed ?? now, onOmitted });
  };
  const printer = new VirtualPrinter(settings, { render: renderAt, waiting });
  const errors = [];
  printer.on('render-error', ({ message }) => errors.push(message));
  return { printer, errors };
}

/** Find mistakes, see check() of VirtualPrinter. */
const check = async (zpl, paper, { isAlone } = {}) => new VirtualPrinter(settingsFor(paper)).check(zpl, { isAlone });

/** The same with stable IDs, totals and what was not checked, see inspect() of VirtualPrinter. */
const inspect = async (zpl, paper, { isAlone, drawn, withOverlaps } = {}) =>
  new VirtualPrinter(settingsFor(paper)).inspect(zpl, { isAlone, drawn, withOverlaps });

/** Correct what has one obvious correction, see fix/index.js. Resolves to { zpl, changes, report }, as inspect() tells it. */
const fix = async (zpl, paper, { inspect: check = (text, options) => inspect(text, paper, options) } = {}) =>
  correct(zpl, settingsFor(paper), check);

/**
 * Find the labels that ZPL prints, without printing them. Stored formats and graphics are filled in, if the same ZPL
 * stores them before. Resolves to { labels, errors }. Each label has its copies, at most 1000, and what
 * printLabel() needs. errors are messages about what is not printed.
 *
 * beforeRender is called with the { width, height } in dots of each image before it is drawn, also of one that ^IS
 * stores. If it throws, the image is not drawn, and errors has the message.
 */
async function listLabels(zpl, paper, { time, beforeRender } = {}) {
  // Without paper, all labels wait. ZPL can end a pause with ~PS, but it cannot load paper
  const { printer, errors } = createPrinter(paper, { time, beforeRender, fault: 'zplPaperOut' });
  try {
    await printer.receive(zpl);
    return { labels: printer.waitingLabels, errors };
  } finally {
    printer.remove();
  }
}

/**
 * Print one copy of a label of listLabels(), for the same paper. copy counts from 1, and matters for serial numbers.
 * Resolves to { label, errors }. label is that of the event of VirtualPrinter, with its image as PNG and its fields, or
 * null if it cannot be printed. With a label, errors are about barcodes that are missing on it.
 */
async function printLabel(job, paper, { copy = 1, time, beforeRender } = {}) {
  if (!Number.isInteger(copy) || copy < 1 || copy > job.copies) {
    throw new Error(`copy must be a whole number between 1 and ${job.copies}, not ${JSON.stringify(copy)}`);
  }
  const waiting = [{ ...job, copies: copy, printed: copy - 1 }];
  const { printer, errors } = createPrinter(paper, { time, beforeRender, waiting });
  let label = null;
  printer.on('label', (printed) => (label = printed));
  try {
    printer.update();
    await printer.printing;
    return { label, errors };
  } finally {
    printer.remove();
  }
}

/**
 * The ZPL of a label of listLabels(), for the same paper, without drawing it. Resolves to { zpl, placed }. zpl has the
 * settings of earlier labels that it needs, but not the files that it recalls. placed is the same with both coordinates
 * in each ^FT. Where that is not possible, it is the same as zpl. beforeRender: see listLabels()
 */
async function completeLabel(job, paper, { beforeRender } = {}) {
  const { media } = new VirtualPrinter(settingsFor(paper)).commands;
  const size = media.settingsFor(job.media);
  const complete = media.complete(job.parts.join('\n'), job.media);
  beforeRender?.(dotsOf(size)); // texts are measured on paper of this size
  const [zpl, placed] = [complete, await completePositions(complete, size)].map((text) =>
    text.slice(Math.max(text.search(/\^XA/i), 0))
  );
  return { zpl, placed };
}

/** Whether the PNG of a label has no dark dot. pixels: the same image, if it is decoded already */
function isBlank(png, pixels = readPixels(png)) {
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) if (data[i] < 128 && data[i + 3] >= 128) return false;
  return true;
}

module.exports = { check, completeLabel, fix, inspect, isBlank, listLabels, printLabel };
