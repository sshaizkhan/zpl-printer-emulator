/**
 * Runs the tools. The server ends this thread when a call takes too long.
 *
 * Without workerData.printer, it runs one call at a time. With it, the thread has one virtual printer, and its calls can
 * wait beside each other.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { runTool } from './answer.mjs';
import { ToolError, toErrorResult } from './errors.mjs';
import { createPrinter } from './printer.mjs';
import { openSession } from './printers/session.mjs';
import { printerTools } from './printers/tools/index.mjs';
import { editingTools } from './editing/index.mjs';
import { tools } from './tools/index.mjs';

const { limits } = workerData;
const all = [...tools, ...editingTools, ...printerTools];
const printer = createPrinter(limits);
const session = workerData.printer ? openSession({ ...workerData.printer, limits }) : null;
const controllers = new Map(); // by the number of the call, for those that can be cancelled

async function call(name, args, signal) {
  const context = { printer, session: await session, signal };
  return runTool(
    all.find((tool) => tool.name === name),
    args,
    context,
    limits
  );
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

session?.catch(() => {}); // the first call tells it

parentPort.on('message', async ({ id, name, args, isCancelled, recordingId }) => {
  if (isCancelled) {
    controllers.get(id)?.abort();
    return;
  }
  const controller = new AbortController();
  controllers.set(id, controller);
  try {
    // For a replay, which runs in the other thread
    if (recordingId) parentPort.postMessage({ id, result: (await session).recordings.find(recordingId) });
    else parentPort.postMessage({ id, result: await call(name, args, controller.signal) });
  } catch (err) {
    if (err instanceof ToolError) parentPort.postMessage({ id, result: toErrorResult(err) });
    else parentPort.postMessage({ id, failure: describe(err) });
  } finally {
    controllers.delete(id);
  }
});
