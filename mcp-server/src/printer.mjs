/** The offline printer of core for the tools, which does no more work than the limits allow. */
import { inflateSync } from 'node:zlib';
import { offline, parseSettings, defaults, readLabel, render } from '../../core/index.js';
import { LayoutError, TooManyLabels, compose } from '../../core/compose/index.js';
import { inchesToDots, labelSize } from '../../core/units.js';
import { ToolError } from './errors.mjs';
import { checkLimit } from './limits.mjs';

const CHECK_SECONDS = 10; // for the labels of a layout, which is less than a call may take
const UNITS = { in: '1', cm: '2', mm: '3' }; // of core/defaults.js
const COMPRESSED = /:Z64:([A-Z\d+/=\s]*)/gi;

/** The paper of a call as core needs it. */
export function toPaper({ width, height, unit, density }) {
  const paper = { width, height, unit: UNITS[unit], density };
  try {
    parseSettings(paper, defaults);
  } catch (err) {
    throw new ToolError('invalid_arguments', `paper: ${err.message}`);
  }
  return paper;
}

/** What the compressed images of ZPL have when they are unpacked, in bytes. More than max counts as max + 1. */
function countUnpacked(zpl, max) {
  let bytes = 0;
  for (const [, data] of zpl.matchAll(COMPRESSED)) {
    try {
      bytes += inflateSync(Buffer.from(data, 'base64'), { maxOutputLength: max - bytes + 1 }).length;
    } catch (err) {
      if (err.code === 'ERR_BUFFER_TOO_LARGE') return max + 1;
      // Otherwise it is damaged, which the printer tells
    }
    if (bytes > max) return max + 1;
  }
  return bytes;
}

/** Throws if there are more dots than the limit allows. */
const checkPixels = (limits, { width, height }) =>
  checkLimit(limits, 'pixels', width * height, `The image of ${width} x ${height} dots has`, 'dots');

/** Throws if the compressed images of ZPL are larger than the limit allows when they are unpacked. */
export function checkUnpacked(limits, zpl) {
  if (countUnpacked(zpl, limits.expandedBytes) <= limits.expandedBytes) return;
  const message = `The unpacked images have more than ${limits.expandedBytes} bytes. ZPL_MCP_MAX_EXPANDED_BYTES sets this`;
  throw new ToolError('limit_exceeded', message);
}

/** render() of core for a VirtualPrinter, within the limits. What it throws is told as the reason of a missing label. */
export const limitRender = (limits) => async (zpl, size, options) => {
  const { width, height } = labelSize(size);
  checkPixels(limits, { width: inchesToDots(width, size.density), height: inchesToDots(height, size.density) });
  checkUnpacked(limits, zpl);
  return render(zpl, size, options);
};

export function createPrinter(limits) {
  const checkExpanded = (bytes) => {
    if (bytes <= limits.expandedBytes) return;
    const what = 'With its stored formats and unpacked images, the ZPL has more than';
    throw new ToolError(
      'limit_exceeded',
      `${what} ${limits.expandedBytes} bytes. Send fewer labels at once, or set ZPL_MCP_MAX_EXPANDED_BYTES`
    );
  };

  // The printer reports an error as a message. One about a limit has to end the call
  async function withinPixels(draw) {
    let refusal = null;
    const beforeRender = (size) => {
      try {
        checkPixels(limits, size);
      } catch (err) {
        refusal ??= err;
        throw err;
      }
    };
    const result = await draw(beforeRender);
    if (refusal) throw refusal;
    return result;
  }

  async function listLabels(zpl, paper, { time } = {}) {
    const converted = toPaper(paper);
    const unpacked = countUnpacked(zpl, limits.expandedBytes);
    checkExpanded(unpacked);
    const listed = await withinPixels((beforeRender) => offline.listLabels(zpl, converted, { time, beforeRender }));
    const parts = new Set(listed.labels.flatMap((label) => label.parts)); // labels can share a graphic
    checkExpanded([...parts].reduce((sum, part) => sum + Buffer.byteLength(part), unpacked));
    return listed;
  }

  /** With labels: how many the ZPL prints. */
  async function inspect(zpl, paper, options) {
    const { labels } = await listLabels(zpl, paper);
    return { ...(await offline.inspect(zpl, toPaper(paper), options)), labels: labels.length };
  }

  return {
    limits,

    /** As in core/offline.js. paper is that of ../arguments.mjs. */
    listLabels,

    async check(zpl, paper, options) {
      await listLabels(zpl, paper); // it has to stay within the limits
      return offline.check(zpl, toPaper(paper), options);
    },

    inspect,

    /** As in core/offline.js. Each ZPL that it tries has to stay within the limits. */
    fix: (zpl, paper) =>
      offline.fix(zpl, toPaper(paper), { inspect: (text, options) => inspect(text, paper, options) }),

    /** As in core/compose, with { least, readRows, most }. What is wrong with the layout or its data is told to the agent. */
    async compose(layout, paper, options) {
      const converted = toPaper(paper);
      const { width, height } = labelSize(converted);
      checkPixels(limits, { width: inchesToDots(width, paper.density), height: inchesToDots(height, paper.density) });
      try {
        return await compose(layout, converted, {
          ...options,
          inspect: (zpl) => inspect(zpl, paper),
          seconds: CHECK_SECONDS,
        });
      } catch (err) {
        if (err instanceof TooManyLabels) throw new ToolError('limit_exceeded', err.message);
        if (err instanceof LayoutError) throw new ToolError('invalid_arguments', `${err.subject}: ${err.message}`);
        throw err;
      }
    },

    async printLabel(label, paper, options) {
      const converted = toPaper(paper);
      const printed = await withinPixels((beforeRender) =>
        offline.printLabel(label, converted, { ...options, beforeRender })
      );
      // Without a reason, something else than drawing has failed
      if (!printed.label && !printed.errors.length) throw new Error('The label was not printed');
      return printed;
    },

    /** The label with what earlier ones have set for it, see completeLabel() of core/offline.js. */
    completeLabel: (label, paper) =>
      withinPixels((beforeRender) => offline.completeLabel(label, toPaper(paper), { beforeRender })),

    /** Throws if an image of this size is not allowed. */
    checkPixels: (size) => checkPixels(limits, size),

    /** For replay() of core. */
    render: limitRender(limits),

    readLabel,
    isBlank: offline.isBlank,
  };
}
