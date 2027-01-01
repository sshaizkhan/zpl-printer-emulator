import { McpServer, ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { version } from '../package.json';
import { runTool } from './answer.mjs';
import { CONTRACT, ToolError, toErrorResult } from './errors.mjs';
import { checkLimit, countText } from './limits.mjs';
import { printerTools } from './printers/tools/index.mjs';
import { getPrompt, prompts } from './prompts.mjs';
import { readResource, resources, resourceTemplates } from './resources.mjs';
import { editingTools } from './editing/index.mjs';
import { moreTools, usualTools, usualToolsOfAll } from './tools/index.mjs';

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

/** Throws if the arguments are not valid or too large. The message names them, but not their values. */
function parseArguments({ input }, args = {}, limits) {
  const { success, data, error } = input.safeParse(args);
  if (!success) {
    const problems = error.issues
      .slice(0, 5)
      .map(({ path, message }) => [path.join('.'), message].filter(Boolean).join(': '));
    throw new ToolError('invalid_arguments', problems.join('. '));
  }
  checkLimit(limits, 'inputBytes', countText(args), 'The text in the arguments has', 'bytes');
  return data;
}

/**
 * An MCP server with the usual tools, whose calls go through the runner. With hasAll, printers or hasEditing, it
 * also has the tools for these.
 */
export function createServer(runner, limits, { printers, hasEditing, hasAll }) {
  const offered = [
    ...(hasAll ? [...usualToolsOfAll, ...moreTools] : usualTools),
    ...(hasEditing ? editingTools : []),
    ...(printers ? printerTools : []),
  ];
  const listed = offered.map(toListed);
  const mcp = new McpServer(
    { name: 'zpl-printer', version },
    { capabilities: { tools: {}, resources: {}, prompts: {} } }
  );
  // registerTool() would answer wrong arguments with a text of its own, and not with an error of the contract
  mcp.server.setRequestHandler('tools/list', () => ({ tools: listed }));
  mcp.server.setRequestHandler('tools/call', async ({ params: { name, arguments: args } }, { mcpReq: { signal } }) => {
    const tool = offered.find((each) => each.name === name);
    if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `There is no tool ${name.slice(0, 100)}`);
    try {
      const parsed = parseArguments(tool, args, limits);
      if (tool.isStatic) return await runTool(tool, parsed, {}, limits);
      return await (printerTools.includes(tool) ? printers : runner).run(name, parsed, signal);
    } catch (err) {
      if (err instanceof ToolError) return toErrorResult(err);
      throw err;
    }
  });

  // These only return text that is in the server. None of them gets to a thread or a printer
  mcp.server.setRequestHandler('resources/list', () => ({ resources }));
  mcp.server.setRequestHandler('resources/templates/list', () => ({ resourceTemplates }));
  mcp.server.setRequestHandler('resources/read', ({ params: { uri } }) => readResource(uri));
  mcp.server.setRequestHandler('prompts/list', () => ({ prompts: prompts.map(({ listed: prompt }) => prompt) }));
  mcp.server.setRequestHandler('prompts/get', ({ params: { name, arguments: args } }) => {
    const prompt = prompts.find((each) => each.listed.name === name);
    if (!prompt) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `There is no prompt ${name.slice(0, 100)}`);
    try {
      return getPrompt(prompt, parseArguments(prompt, args, limits), { hasPrinters: !!printers, hasAll });
    } catch (err) {
      if (err instanceof ToolError) throw new ProtocolError(ProtocolErrorCode.InvalidParams, err.message); // it has no codes
      throw err;
    }
  });
  return mcp;
}
