import { Worker } from 'node:worker_threads';
import { ToolError, toErrorResult } from './errors.mjs';
import { checkLimit } from './limits.mjs';

export const WATCH_MS = 100; // between two looks at the memory. V8 enforces its own limits for a thread far too late

export const FAILED = new ToolError('internal_error', 'The server has failed. This says nothing about the label');

/** Starts a thread. data: its workerData. */
export function startThread(file, data) {
  const worker = new Worker(file, {
    workerData: data,
    env: {}, // no setting of the emulator counts here, such as LABELARY_URL
    // What it writes can have a part of a label, and must not get between the messages of the protocol
    stdout: true,
    stderr: true,
  });
  worker.stdout.resume();
  worker.stderr.resume();
  return worker;
}

/**
 * Runs the calls in a worker thread, one after the other. Drawing is WebAssembly that nothing can interrupt, so a call
 * that takes too long or is cancelled ends with its thread. The next one gets a new thread.
 */
export class Runner {
  /** file: the worker. log: is told about failures, without any part of a label. */
  constructor(file, limits, log) {
    Object.assign(this, { file, limits, log });
    this.worker = null;
    this.stopping = null; // a promise while a thread ends
    this.current = null;
    this.waiting = [];
    this.isClosed = false;
  }

  get isBusy() {
    return !!(this.current || this.stopping);
  }

  /** Resolves to the result of the tool, which can be an error. Rejects if signal is aborted or the runner is closed. */
  async run(name, args, signal) {
    signal.throwIfAborted();
    if (this.isClosed) throw new Error('The server is closed');
    const calls = this.waiting.length + (this.current ? 1 : 0);
    checkLimit(this.limits, 'calls', calls + 1, 'With this one, the server has', 'calls at the same time');
    return new Promise((resolve, reject) => {
      const job = { name, args };
      const cancel = () => {
        this.waiting = this.waiting.filter((other) => other !== job);
        job.finish(() => reject(signal.reason));
        if (this.current === job) this._stop();
      };
      job.finish = (settle) => {
        signal.removeEventListener('abort', cancel);
        clearTimeout(job.timer);
        clearInterval(job.watch);
        settle();
      };
      job.resolve = (result) => job.finish(() => resolve(result));
      job.reject = (error) => job.finish(() => reject(error));
      signal.addEventListener('abort', cancel, { once: true });
      this.waiting.push(job);
      this._next();
    });
  }

  /** Ends everything. Calls that still run are rejected. */
  async close() {
    this.isClosed = true;
    const jobs = [this.current, ...this.waiting].filter(Boolean);
    this.waiting = [];
    await this._stop();
    for (const job of jobs) job.reject(new Error('The server is closed'));
  }

  get _outOfMemory() {
    const message = `It needs more than ${this.limits.memoryBytes} bytes of memory. ZPL_MCP_MAX_MEMORY_BYTES sets this`;
    return new ToolError('limit_exceeded', message);
  }

  _next() {
    if (this.current || this.stopping || !this.waiting.length) return;
    const job = this.waiting.shift();
    this.current = job;
    this.worker ??= this._start();
    job.timer = setTimeout(() => {
      const message = `It took longer than ${this.limits.timeoutMs} ms and was stopped. ZPL_MCP_TIMEOUT_MS sets this`;
      this._fail(new ToolError('timeout', message));
    }, this.limits.timeoutMs);
    job.watch = setInterval(() => {
      if (process.memoryUsage.rss() > this.limits.memoryBytes) this._fail(this._outOfMemory);
    }, WATCH_MS);
    this.worker.postMessage({ name: job.name, args: job.args });
  }

  _start() {
    const worker = startThread(this.file, { limits: this.limits });
    const whenCurrent = (handle) => (value) => worker === this.worker && handle(value);
    worker.on(
      'message',
      whenCurrent(({ result, failure }) => {
        if (failure) this._crash(failure);
        else this._finish(result);
      })
    );
    worker.on(
      'error',
      whenCurrent((err) => {
        if (err?.code !== 'ERR_WORKER_OUT_OF_MEMORY') this._crash(err?.name);
        else this._fail(this._outOfMemory);
      })
    );
    worker.on(
      'exit',
      whenCurrent((code) => this._crash(`The thread has ended with ${code}`))
    );
    return worker;
  }

  _finish(result) {
    const job = this.current;
    this.current = null;
    job?.resolve(result);
    this._next();
  }

  _crash(reason) {
    this.log(`${this.current?.name ?? 'The idle thread'} has failed: ${reason}`);
    this._fail(FAILED);
  }

  // The thread can be in any state then, so the next call gets another one
  _fail(error) {
    const job = this.current;
    this._stop();
    job?.resolve(toErrorResult(error));
  }

  // The next thread only starts once this one is gone, so that there is only the memory of one
  async _stop() {
    const { worker } = this;
    this.worker = null;
    this.current = null;
    if (worker) {
      this.stopping = worker.terminate();
      await this.stopping;
      this.stopping = null;
    }
    this._next();
  }
}
