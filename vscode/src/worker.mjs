/** Runs beside VS Code, which would stop while a label is drawn otherwise. */
import { parentPort } from 'node:worker_threads';
import * as tasks from './print.mjs';

parentPort.on('message', async ({ id, task, zpl, settings }) => {
  try {
    parentPort.postMessage({ id, result: await tasks[task](zpl, settings) });
  } catch (err) {
    parentPort.postMessage({ id, error: err.message });
  }
});
