/** The offline printer of core for the tools, which does no more work than the limits allow. */
import { inflateSync } from 'node:zlib';
import { offline, parseSettings, defaults, readLabel } from '../../core/index.js';
import { ToolError } from './errors.mjs';
import { checkLimit } from './limits.mjs';

const UNITS = { in: '1', cm: '2', mm: '3' }; // of core/defaults.js
const COMPRESSED = /:Z64:([A-Z\d+/=\s]*)/gi;

/** The paper of a call as core needs it. */
function toPaper({ width, height, unit, density }) {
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

export function createPrinter(limits) {
  const checkExpanded = (bytes) => {
    if (bytes <= limits.expandedBytes) return;
    const what = 'With its stored formats and unpacked images, the ZPL has more than';
    throw new ToolError(
      'limit_exceeded',
      `${what} ${limits.expandedBytes} bytes. Send fewer labels at once, or set ZPL_MCP_MAX_EXPANDED_BYTES`
    );
  };

  const checkPixels = (width, height) =>
    checkLimit(limits, 'pixels', width * height, `The image of ${width} x ${height} dots has`, 'dots');

  // The printer reports an error as a message. One about a limit has to end the call
  async function withinPixels(draw) {
    let refusal = null;
    const beforeRender = ({ width, height }) => {
      try {
        checkPixels(width, height);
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

  return {
    /** As in core/offline.js. paper is that of ../arguments.mjs. */
    listLabels,

    async check(zpl, paper, options) {
      await listLabels(zpl, paper); // it has to stay within the limits
      return offline.check(zpl, toPaper(paper), options);
    },

    /** With labels: how many the ZPL prints. */
    async inspect(zpl, paper, options) {
      const { labels } = await listLabels(zpl, paper);
      return { ...(await offline.inspect(zpl, toPaper(paper), options)), labels: labels.length };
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
    checkPixels,
    readLabel,
    isBlank: offline.isBlank,
  };
}
