// The parts of crypto, net and zlib that the printers need in the online demo
import { EventEmitter } from 'events';
import { unzlibSync, zlibSync } from 'fflate';

export const randomUUID = () => crypto.randomUUID();

/** Nothing can connect to a browser, so this only says that it is listening. */
export const createServer = () =>
  Object.assign(new EventEmitter(), {
    listening: false,
    listen() {
      this.listening = true;
      queueMicrotask(() => this.emit('listening'));
    },
    close() {
      this.listening = false;
      queueMicrotask(() => this.emit('close'));
    },
  });

export const deflateSync = (data) => Buffer.from(zlibSync(data));
export const inflateSync = (data) => Buffer.from(unzlibSync(data));
