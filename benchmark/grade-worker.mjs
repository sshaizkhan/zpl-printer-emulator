/** Grades the tasks that it is sent, each with its solution, so that several can be graded at the same time. */
import { parentPort } from 'node:worker_threads';
import { grade } from './grade.mjs';

parentPort.on('message', async (task) => parentPort.postMessage(await grade(task, task.solution)));
