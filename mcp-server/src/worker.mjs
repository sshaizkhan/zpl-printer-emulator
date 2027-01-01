/** Runs the tools, one call at a time. The server ends this thread when a call takes too long. */
import { parentPort, workerData } from 'node:worker_threads';
import { CONTRACT, ToolError, toErrorResult } from './errors.mjs';
import { checkLimit } from './limits.mjs';
import { createPrinter } from './printer.mjs';
import { tools } from './tools/index.mjs';

const { limits } = workerData;
const printer = createPrinter(limits);

function toResult({ result, text, png }) {
  const content = [{ type: 'text', text }];
  if (png) content.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
  return { structuredContent: { contract: CONTRACT, ...result }, content };
}

async function call(name, args) {
  const answer = toResult(await tools.find((tool) => tool.name === name).run(args, { printer }));
  checkLimit(limits, 'responseBytes', Buffer.byteLength(JSON.stringify(answer)), 'The response has', 'bytes');
  return answer;
}

/** The kind of an error, and where it was thrown. Its message can have a part of the label. */
function describe(err) {
  if (!(err instanceof Error)) return 'Something else than an error was thrown';
  const { name, message, stack = '' } = err;
  const start = stack.indexOf(message);
  if (start < 0) return name; // the message was changed, so where it ends in the stack is not known
  const [, place = ''] = stack.slice(start + message.length).split('\n');
  return `${name} ${place.trim()}`;
}

parentPort.on('message', async ({ name, args }) => {
  try {
    parentPort.postMessage({ result: await call(name, args) });
  } catch (err) {
    if (err instanceof ToolError) parentPort.postMessage({ result: toErrorResult(err) });
    else parentPort.postMessage({ failure: describe(err) });
  }
});
