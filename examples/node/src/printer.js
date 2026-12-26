const net = require('net');

const TIMEOUT_MS = 5000;

class PrinterError extends Error {}

/** Send something to the printer, and wait for its reply if one is expected. */
function send({ host, port }, data, isComplete) {
  return new Promise((resolve, reject) => {
    let reply = '';
    const socket = net.connect({ host, port, timeout: TIMEOUT_MS });
    socket.setEncoding('latin1');
    socket.on('connect', () => (isComplete ? socket.write(data) : socket.end(data)));
    socket.on('data', (chunk) => {
      reply += chunk;
      if (isComplete?.(reply)) socket.end();
    });
    socket.on('close', () => resolve(reply));
    socket.on('timeout', () => socket.destroy(new Error('no answer')));
    socket.on('error', (err) => reject(new PrinterError(`Cannot reach the printer: ${err.message}`)));
  });
}

/** What keeps the printer from printing, from its reply to ~HS. */
async function readProblems(address) {
  const reply = await send(address, '~HS', (text) => text.split('\x03').length > 3); // three lines
  const [first = [], second = []] = reply.split('\x03').map((line) => line.replace(/^\s*\x02/, '').split(','));
  const flags = {
    'no paper': first[1],
    paused: first[2],
    'head open': second[2],
    'no ribbon': second[3],
  };
  return Object.keys(flags).filter((problem) => flags[problem] === '1');
}

/** Print all labels, or none if the printer is not ready. */
async function print(address, labels) {
  const problems = await readProblems(address);
  if (problems.length) throw new PrinterError(`The printer is not ready: ${problems.join(', ')}`);
  await send(address, labels.join('\n'));
}

module.exports = { print, PrinterError };
