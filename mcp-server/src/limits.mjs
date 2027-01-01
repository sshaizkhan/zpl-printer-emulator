/** What a call may cost. Each limit can be changed with an environment variable of the server, up to max. */
import { ToolError } from './errors.mjs';

const MIB = 1024 * 1024;

const LIMITS = {
  inputBytes: { variable: 'ZPL_MCP_MAX_INPUT_BYTES', value: MIB, max: 16 * MIB },
  expandedBytes: { variable: 'ZPL_MCP_MAX_EXPANDED_BYTES', value: 16 * MIB, max: 64 * MIB },
  pixels: { variable: 'ZPL_MCP_MAX_PIXELS', value: 25e6, max: 250e6 }, // the largest label has 211 million
  responseBytes: { variable: 'ZPL_MCP_MAX_RESPONSE_BYTES', value: 5 * MIB, max: 64 * MIB },
  memoryBytes: { variable: 'ZPL_MCP_MAX_MEMORY_BYTES', value: 1536 * MIB, max: 16384 * MIB }, // of the whole server
  calls: { variable: 'ZPL_MCP_MAX_CALLS', value: 16, max: 100 },
  printers: { variable: 'ZPL_MCP_MAX_PRINTERS', value: 4, max: 16 },
  idleMs: { variable: 'ZPL_MCP_PRINTER_IDLE_MS', value: 900000, max: 86400000 }, // before a printer is removed
  timeoutMs: { variable: 'ZPL_MCP_TIMEOUT_MS', value: 20000, max: 600000 },
};

/** Throws if a variable is not valid. */
export function readLimits(environment) {
  const read = ({ variable, value, max }) => {
    const given = environment[variable];
    if (given === undefined || given === '') return value;
    if (/^\d+$/.test(given) && given >= 1 && given <= max) return Number(given);
    throw new Error(`${variable} must be a whole number between 1 and ${max}, not ${JSON.stringify(given)}`);
  };
  return Object.fromEntries(Object.entries(LIMITS).map(([name, limit]) => [name, read(limit)]));
}

/** Whether the server offers all tools, virtual printers, whether these may open a port, and the tools that edit ZPL. Throws if a variable is not valid. */
export function readFeatures(environment) {
  const read = (variable) => {
    const given = environment[variable] || 'false';
    if (given === 'true' || given === 'false') return given === 'true';
    throw new Error(`${variable} must be true or false, not ${JSON.stringify(given)}`);
  };
  const [printers, ports] = [read('ZPL_MCP_PRINTERS'), read('ZPL_MCP_PRINTER_PORTS')];
  if (ports && !printers) throw new Error('ZPL_MCP_PRINTER_PORTS needs ZPL_MCP_PRINTERS=true');
  return { printers, ports, editing: read('ZPL_MCP_EDITING'), all: read('ZPL_MCP_ALL_TOOLS') };
}

/** Throws if there is more than a limit allows. what starts the message, such as "The image has". */
export function checkLimit(limits, name, amount, what, unit) {
  if (amount <= limits[name]) return;
  const { variable } = LIMITS[name];
  const message = `${what} ${amount} ${unit}, and at most ${limits[name]} are allowed. ${variable} sets this`;
  throw new ToolError('limit_exceeded', message);
}

/** The bytes of all text in the arguments of a call. */
export function countText(value) {
  if (typeof value === 'string') return Buffer.byteLength(value);
  if (!value || typeof value !== 'object') return 0;
  return Object.values(value).reduce((sum, part) => sum + countText(part), 0);
}

/** The largest message that is read: JSON can need 6 bytes for one, and there is more in it than the text. */
export const messageBytes = ({ inputBytes }) => 6 * inputBytes + MIB;
