/** Connects to a server as a client does. */
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

/** Runs use(client) with a server of its own. Resolves to what the server has written to its error output. */
export async function withServer({ command = process.execPath, args = [], env = {}, cwd = tmpdir(), options }, use) {
  const transport = new StdioClientTransport({
    command,
    args,
    cwd,
    env: { ...process.env, ZPL_MCP_ALL_TOOLS: 'true', ...env },
    stderr: 'pipe',
  });
  let errors = '';
  transport.stderr.on('data', (chunk) => (errors += chunk));
  const client = new Client({ name: 'test', version: '1.0.0' }, options);
  let ended = 'It still runs';
  try {
    const connected = client.connect(transport); // starts the process before it returns
    transport._process?.once('exit', (code, signal) => (ended = `It has ended with ${signal ?? code}`));
    await connected;
    await use(client);
  } catch (err) {
    // The client only tells that the connection was closed, and not why
    if (err?.code === 'CONNECTION_CLOSED') err.message += `. ${ended}. Its error output: ${errors || 'none'}`;
    throw err;
  } finally {
    await client.close();
  }
  return errors;
}

/** Calls a tool, and resolves to { result, text, png }. Throws if it has no answer. */
export async function ask(client, name, args) {
  const { isError, structuredContent, content } = await client.callTool({ name, arguments: args });
  const [{ text }, image] = content;
  if (isError) throw new Error(text);
  return { result: structuredContent, text, png: image && Buffer.from(image.data, 'base64') };
}
