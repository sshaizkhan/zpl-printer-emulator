// Loaded into the server with NODE_OPTIONS: whatever uses the network fails, and is told in its error output
const net = require('node:net');
const dgram = require('node:dgram');
const dns = require('node:dns');
const { writeSync } = require('node:fs');
const threads = require('node:worker_threads');

const refuse = () => {
  writeSync(2, 'The network was used\n'); // the server discards what its thread writes to process.stderr
  throw new Error('The network was used');
};
net.Socket.prototype.connect = refuse;
net.Server.prototype.listen = refuse;
dgram.Socket.prototype.bind = refuse;
dns.lookup = refuse;
globalThis.fetch = refuse;

// The tools run in a thread, which does not get NODE_OPTIONS
const { Worker } = threads;
threads.Worker = class extends Worker {
  constructor(file, options) {
    super(file, { ...options, execArgv: ['--require', __filename] });
  }
};
