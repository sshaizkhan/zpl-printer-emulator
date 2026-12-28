import path from 'node:path';
import { Worker } from 'node:worker_threads';

const PATIENCE = 30_000; // ms, until a task counts as hung

/** The printer in its worker, which is started when it is needed. */
export class Printer {
  constructor(file = path.join(__dirname, 'worker.js')) {
    this.file = file;
    this.worker = null;
    this.tasks = new Map(); // what to do with the results, by their id
    this.lastId = 0;
  }

  /** Resolves to { labels, errors, isCut }, see print.mjs */
  print(zpl, settings) {
    return this.#run('print', zpl, settings);
  }

  /** Resolves to the problems of core/check */
  check(zpl, settings) {
    return this.#run('check', zpl, settings);
  }

  dispose() {
    this.#stop(new Error('The printer was stopped'));
  }

  #run(task, zpl, settings) {
    this.worker ??= this.#start();
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      this.tasks.set(id, { resolve, reject });
      this.worker.postMessage({ id, task, zpl, settings });
      this.#watch();
    });
  }

  #start() {
    const worker = new Worker(this.file);
    const isCurrent = () => this.worker === worker;
    worker.on('message', ({ id, result, error }) => {
      const task = this.tasks.get(id);
      this.tasks.delete(id);
      this.#watch();
      if (error === undefined) task?.resolve(result);
      else task?.reject(new Error(error));
    });
    worker.on('error', (err) => isCurrent() && this.#stop(err));
    worker.on('exit', () => isCurrent() && this.#stop(new Error('The printer stopped')));
    return worker;
  }

  // Tasks are handled one after the other, so each answer shows that the worker is alive
  #watch() {
    clearTimeout(this.timer);
    if (!this.tasks.size) return;
    this.timer = setTimeout(() => this.#stop(new Error('This takes too long')), PATIENCE);
  }

  #stop(err) {
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = null;
    const tasks = [...this.tasks.values()];
    this.tasks.clear();
    for (const { reject } of tasks) reject(err);
  }
}
