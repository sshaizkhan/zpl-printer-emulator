import { McpServer, ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { version } from '../package.json';
import { CONTRACT, ToolError, toErrorResult } from './errors.mjs';
import { checkLimit, countText } from './limits.mjs';
import { tools } from './tools/index.mjs';

const ERROR = z.strictObject({
  contract: z.literal(CONTRACT),
  error: z.strictObject({
    code: z.enum(['invalid_arguments', 'limit_exceeded', 'timeout', 'internal_error']),
    message: z.string(),
  }),
});

// Some clients compare errors with the schema too, so it has both
function toOutputSchema(output) {
  const [result, error] = [output.extend({ contract: z.literal(CONTRACT) }), ERROR].map((schema) => {
    const { $schema, ...json } = z.toJSONSchema(schema);
    return json;
  });
  return { type: 'object', anyOf: [result, error] };
}

const listed = tools.map(({ name, title, description, input, output, annotations }) => ({
  name,
  title,
  description,
  inputSchema: z.toJSONSchema(input, { io: 'input' }),
  outputSchema: toOutputSchema(output),
  annotations: { readOnlyHint: true, openWorldHint: false, ...annotations },
}));

/** Throws if the arguments are not valid. The message names them, but not their values. */
function parseArguments({ input }, args = {}) {
  const { success, data, error } = input.safeParse(args);
  if (success) return data;
  const problems = error.issues
    .slice(0, 5)
    .map(({ path, message }) => [path.join('.'), message].filter(Boolean).join(': '));
  throw new ToolError('invalid_arguments', problems.join('. '));
}

/** An MCP server with all tools, whose calls go through the runner. */
export function createServer(runner, limits) {
  const mcp = new McpServer({ name: 'zpl-printer', version }, { capabilities: { tools: {} } });
  // registerTool() would answer wrong arguments with a text of its own, and not with an error of the contract
  mcp.server.setRequestHandler('tools/list', () => ({ tools: listed }));
  mcp.server.setRequestHandler('tools/call', async ({ params: { name, arguments: args } }, { mcpReq: { signal } }) => {
    const tool = tools.find((each) => each.name === name);
    if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `There is no tool ${name.slice(0, 100)}`);
    try {
      const parsed = parseArguments(tool, args);
      checkLimit(limits, 'inputBytes', countText(args), 'The text in the arguments has', 'bytes');
      return await runner.run(name, parsed, signal);
    } catch (err) {
      if (err instanceof ToolError) return toErrorResult(err);
      throw err;
    }
  });
  return mcp;
}
