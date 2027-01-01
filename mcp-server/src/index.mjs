#!/usr/bin/env node
/** Serves MCP over stdin and stdout, until stdin ends. Everything else goes to the error output. */
import path from 'node:path';
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { messageBytes, readLimits } from './limits.mjs';
import { Runner } from './runner.mjs';
import { createServer } from './server.mjs';

const log = (message) => process.stderr.write(`zpl-printer-mcp: ${message}\n`);

function start() {
  const limits = readLimits(process.env);
  const runner = new Runner(path.join(__dirname, 'worker.js'), limits, log);
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: messageBytes(limits) });
  let hasEnded = false;
  process.stdin.once('end', () => (hasEnded = true));
  // Its message can have a part of what was sent, so only the kind is told
  const onerror = ({ name }) => log(`A message could not be handled: ${name}`);
  serveStdio(() => createServer(runner, limits), { transport, onerror });

  const { onclose } = transport;
  transport.onclose = () => {
    onclose();
    runner.close();
    if (hasEnded || process.stdin.destroyed) return;
    log(`The connection was closed. A message can have at most ${messageBytes(limits)} bytes`);
    process.exitCode = 1;
    process.stdin.destroy(); // it would keep the process
  };
}

try {
  start();
} catch (err) {
  log(err.message);
  process.exitCode = 1;
}
