import { McpServer, ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { version } from '../package.json';
import { CONTRACT, ToolError, toErrorResult } from './errors.mjs';
import { checkLimit, countText } from './limits.mjs';
import { printerTools } from './printers/tools/index.mjs';
import { editingTools } from './editing/index.mjs';
import { tools } from './tools/index.mjs';

const CODES = ['invalid_arguments', 'limit_exceeded', 'timeout', 'internal_error'];
const errorWith = (codes) =>
  z.strictObject({
    contract: z.literal(CONTRACT),
    error: z.strictObject({ code: z.enum(codes), message: z.string() }),
  });

// Without the version of JSON Schema, which is the usual one of MCP. The agent would pay for it with each tool
function toSchema(schema, options) {
  const { $schema, ...json } = z.toJSONSchema(schema, options);
  return json;
}

// Some clients compare errors with the schema too, so it has both
function toOutputSchema(output, codes = []) {
  const result = toSchema(output.extend({ contract: z.literal(CONTRACT) }));
  return { type: 'object', anyOf: [result, toSchema(errorWith([...CODES, ...codes]))] };
}

const toListed = ({ name, title, description, input, output, annotations, codes }) => ({
  name,
  title,
  description,
  inputSchema: toSchema(input, { io: 'input' }),
  outputSchema: toOutputSchema(output, codes),
  annotations: { readOnlyHint: true, openWorldHint: false, ...annotations },
});

/** Throws if the arguments are not valid. The message names them, but not their values. */
function parseArguments({ input }, args = {}) {
  const { success, data, error } = input.safeParse(args);
  if (success) return data;
  const problems = error.issues
    .slice(0, 5)
    .map(({ path, message }) => [path.join('.'), message].filter(Boolean).join(': '));
  throw new ToolError('invalid_arguments', problems.join('. '));
}

/**
 * An MCP server with the usual tools, whose calls go through the runner. With printers or hasEditing, it also has the
 * tools for these.
 */
export function createServer(runner, limits, { printers, hasEditing }) {
  const offered = [...tools, ...(hasEditing ? editingTools : []), ...(printers ? printerTools : [])];
  const listed = offered.map(toListed);
  const mcp = new McpServer({ name: 'zpl-printer', version }, { capabilities: { tools: {} } });
  // registerTool() would answer wrong arguments with a text of its own, and not with an error of the contract
  mcp.server.setRequestHandler('tools/list', () => ({ tools: listed }));
  mcp.server.setRequestHandler('tools/call', async ({ params: { name, arguments: args } }, { mcpReq: { signal } }) => {
    const tool = offered.find((each) => each.name === name);
    if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `There is no tool ${name.slice(0, 100)}`);
    try {
      const parsed = parseArguments(tool, args);
      checkLimit(limits, 'inputBytes', countText(args), 'The text in the arguments has', 'bytes');
      return await (printerTools.includes(tool) ? printers : runner).run(name, parsed, signal);
    } catch (err) {
      if (err instanceof ToolError) return toErrorResult(err);
      throw err;
    }
  });
  return mcp;
}
