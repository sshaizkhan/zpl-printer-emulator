import { randomBytes } from 'node:crypto';
import { CONTRACT, ToolError, toErrorResult } from '../errors.mjs';
import { checkLimit } from '../limits.mjs';
import { FAILED, WATCH_MS, startThread } from '../runner.mjs';

const MAX_REASONS = 100; // of printers that are gone
const LOOKS = 5; // at the memory, before the printers are removed. What a call needed can take a moment to be free

/**
 * The virtual printers of this server. Each has a thread of its own, so nothing that it does can hold up the others or
 * the tools without a printer, and everything that it has is gone with the thread: waits, port, files and recordings.
 * Only this process knows their IDs, so those of another server do not work.
 */
export class Printers {
  /** file: the worker. runner: for replays. hasPorts: whether printers may open a port. log: see Runner */
  constructor(file, limits, { log, runner, hasPorts }) {
    Object.assign(this, { file, limits, log, runner, hasPorts });
    this.threads = new Map(); // { id, worker, calls, timer } by the ID of the printer
    this.reasons = new Map(); // why a printer is gone, by its ID
    this.lastCall = 0;
    this.watch = null;
    this.looks = 0;
    this.isClosed = false;
  }

  /** As run() of Runner. */
  async run(name, args, signal) {
    signal.throwIfAborted();
    if (this.isClosed) throw new Error('The server is closed');
    if (name === 'create_printer') return this._create(args, signal);
    if (name === 'replay_recording') return this._replay(args, signal);
    const thread = this._find(args.printerId);
    if (name !== 'delete_printer') return this._call(thread, { name, args }, signal);
    await this._remove(thread, 'was deleted', new ToolError('not_found', 'The printer was deleted meanwhile'));
    const text = `${thread.id} is deleted, with its labels, files and recordings.`;
    return { structuredContent: { contract: CONTRACT, deleted: true }, content: [{ type: 'text', text }] };
  }

  /** Removes all printers. Calls that still run are rejected. */
  async close() {
    this.isClosed = true;
    const removed = [...this.threads.values()].map((thread) => {
      for (const { reject } of thread.calls.values()) reject(new Error('The server is closed'));
      return this._remove(thread, 'is gone', FAILED);
    });
    await Promise.all(removed);
  }

  async _create(options, signal) {
    if (options.port && !this.hasPorts) {
      const message = 'port: This server opens no ports. ZPL_MCP_PRINTER_PORTS=true in its configuration allows it';
      throw new ToolError('invalid_arguments', message);
    }
    checkLimit(this.limits, 'printers', this.threads.size + 1, 'With this one, there are', 'printers');
    const id = `printer_${randomBytes(9).toString('base64url')}`;
    const worker = startThread(this.file, { limits: this.limits, printer: { id, options } });
    const thread = { id, worker, calls: new Map(), timer: null };
    this.threads.set(id, thread);
    this.watch ??= setInterval(() => this._checkMemory(), WATCH_MS);
    worker.on('message', ({ id: number, result, failure }) => {
      if (failure) this._crash(thread, failure);
      else thread.calls.get(number)?.resolve(result);
    });
    worker.on('error', (err) => this._crash(thread, err?.name));
    worker.on('exit', (code) => this._crash(thread, `The thread has ended with ${code}`));
    try {
      const answer = await this._call(thread, { name: 'create_printer', args: options }, signal);
      if (answer.isError) await this._remove(thread, 'could not be created', FAILED);
      return answer;
    } catch (err) {
      await this._remove(thread, 'was cancelled', FAILED); // nobody knows its ID
      throw err;
    }
  }

  // In the thread of the runner, so the printer that was recorded does not notice it
  async _replay({ printerId, recordingId, recording }, signal) {
    if (recording) return this.runner.run('replay_recording', { recording }, signal);
    const found = await this._call(this._find(printerId), { recordingId }, signal);
    return found.isError ? found : this.runner.run('replay_recording', { recording: found }, signal);
  }

  _find(id) {
    const thread = this.threads.get(id);
    if (thread) return thread;
    const reason = this.reasons.get(id);
    throw new ToolError('not_found', reason ? `This printer ${reason}` : 'This server has no printer with this ID');
  }

  async _call(thread, { name, args = {}, recordingId }, signal) {
    const calls = [...this.threads.values()].reduce((sum, each) => sum + each.calls.size, 0);
    checkLimit(this.limits, 'calls', calls + 1, 'With this one, the printers have', 'calls at the same time');
    const id = ++this.lastCall;
    clearTimeout(thread.timer);
    return new Promise((resolve, reject) => {
      const cancel = () => {
        thread.worker.postMessage({ id, isCancelled: true });
        call.reject(signal.reason);
      };
      const allowed = this.limits.timeoutMs + (args.waitMs ?? 0);
      const timer = setTimeout(() => {
        const message = `The printer has not answered within ${allowed} ms, and was removed. ZPL_MCP_TIMEOUT_MS sets this`;
        this._remove(thread, 'did not answer in time, and was removed', new ToolError('timeout', message));
      }, allowed);
      const finish = (settle) => (value) => {
        if (!thread.calls.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        if (!thread.calls.size && this.threads.has(thread.id)) this._expireLater(thread);
        settle(value);
      };
      const call = { resolve: finish(resolve), reject: finish(reject) };
      thread.calls.set(id, call);
      signal.addEventListener('abort', cancel, { once: true });
      thread.worker.postMessage({ id, name, args, recordingId });
    });
  }

  _expireLater(thread) {
    const { idleMs } = this.limits;
    const reason = `has expired, because there was no call for ${idleMs} ms. ZPL_MCP_PRINTER_IDLE_MS sets this`;
    thread.timer = setTimeout(() => this._remove(thread, reason, FAILED), idleMs);
  }

  _crash(thread, reason) {
    if (!this.threads.has(thread.id)) return; // it was removed
    this.log(`A printer has failed: ${reason}`);
    this._remove(thread, 'has failed, and is gone', FAILED);
  }

  /** reason: for later calls. error: for those that still run. Resolves once its port is free. */
  async _remove(thread, reason, error) {
    if (!this.threads.delete(thread.id)) return;
    this.reasons.set(thread.id, reason);
    if (this.reasons.size > MAX_REASONS) this.reasons.delete(this.reasons.keys().next().value);
    clearTimeout(thread.timer);
    for (const call of [...thread.calls.values()]) call.resolve(toErrorResult(error));
    if (!this.threads.size) {
      clearInterval(this.watch);
      this.watch = null;
    }
    await thread.worker.terminate();
  }

  // Nobody can tell which thread has how much. A call of the runner can also be the reason, and is stopped there
  _checkMemory() {
    const isOver = !this.runner.isBusy && process.memoryUsage.rss() > this.limits.memoryBytes;
    this.looks = isOver ? this.looks + 1 : 0;
    if (this.looks < LOOKS) return;
    this.looks = 0;
    const sets = `more than ${this.limits.memoryBytes} bytes of memory. ZPL_MCP_MAX_MEMORY_BYTES sets this`;
    const error = new ToolError('limit_exceeded', `The printers needed ${sets}. All were removed`);
    for (const thread of [...this.threads.values()]) this._remove(thread, `was removed: all needed ${sets}`, error);
  }
}
