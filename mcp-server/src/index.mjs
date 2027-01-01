#!/usr/bin/env node
/** Serves MCP over stdin and stdout, until stdin ends. Everything else goes to the error output. */
import path from 'node:path';
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { messageBytes, readFeatures, readLimits } from './limits.mjs';
import { Printers } from './printers/printers.mjs';
import { Runner } from './runner.mjs';
import { createServer } from './server.mjs';

const log = (message) => process.stderr.write(`zpl-printer-mcp: ${message}\n`);

function start() {
  const limits = readLimits(process.env);
  const features = readFeatures(process.env);
  const worker = path.join(__dirname, 'worker.js');
  const runner = new Runner(worker, limits, log);
  const printers = features.printers ? new Printers(worker, limits, { log, runner, hasPorts: features.ports }) : null;
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: messageBytes(limits) });
  let hasEnded = false;
  process.stdin.once('end', () => (hasEnded = true));
  // Its message can have a part of what was sent, so only the kind is told
  const onerror = ({ name }) => log(`A message could not be handled: ${name}`);
  serveStdio(() => createServer(runner, limits, { printers, hasEditing: features.editing, hasAll: features.all }), {
    transport,
    onerror,
  });

  const { onclose } = transport;
  transport.onclose = () => {
    onclose();
    runner.close();
    printers?.close();
    if (hasEnded || process.stdin.destroyed) return;
    log(`The connection was closed. A message can have at most ${messageBytes(limits)} bytes`);
    process.exitCode = 1;
    process.stdin.destroy(); // it would keep the process
  };
}

// In a container it is process 1, which ignores these signals unless it handles them
if (process.pid === 1) for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit());

try {
  start();
} catch (err) {
  log(err.message);
  process.exitCode = 1;
}
