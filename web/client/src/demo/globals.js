import { Buffer } from 'buffer';

// What Node.js has everywhere, and a browser does not
globalThis.Buffer = Buffer;
globalThis.setImmediate = (callback) => setTimeout(callback);
