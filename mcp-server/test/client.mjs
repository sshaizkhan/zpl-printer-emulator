/** Connects to a server as a client does. */
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

/** Runs use(client) with a server of its own. Resolves to what the server has written to its error output. */
export async function withServer({ command = process.execPath, args = [], env = {}, options }, use) {
  const transport = new StdioClientTransport({
    command,
    args,
    cwd: tmpdir(),
    env: { ...process.env, ...env },
    stderr: 'pipe',
  });
  let errors = '';
  transport.stderr.on('data', (chunk) => (errors += chunk));
  const client = new Client({ name: 'test', version: '1.0.0' }, options);
  await client.connect(transport);
  try {
    await use(client);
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
