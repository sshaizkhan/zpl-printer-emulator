const net = require('net');

const HOLD_MS = 10000;

/** Resolves to a server that listens, or to null if another program uses the port or Windows has reserved it. */
function listen({ host, port }) {
  return new Promise((resolve) => {
    const server = net.createServer({ allowHalfOpen: true }, (sock) => sock.destroy());
    // Other problems are told when the printer is started
    server.on('error', ({ code }) => resolve(['EADDRINUSE', 'EACCES'].includes(code) ? null : server));
    server.on('listening', () => resolve(server));
    server.listen(Number(port), host);
  });
}

/**
 * Keep a port for a new printer, so that another program, such as a second emulator, does not take it before the printer
 * is started. Nobody may start the printer, so it is not kept for long. Resolves to null if the port is not free, or to
 * - port
 * - take()     returns the server that listens there, for the printer, or undefined if it is not kept (any more)
 * - release()  gives the port back
 */
async function holdPort({ host, port }) {
  // On macOS and Windows, 0.0.0.0 can be free although a program listens at 127.0.0.1
  const local = await listen({ host: '127.0.0.1', port });
  local?.close();
  let server = local && (await listen({ host, port }));
  if (!server) return null;

  const take = () => {
    const taken = server?.listening ? server : undefined;
    clearTimeout(timer);
    server = null; // it is the printer's from now on
    taken?.removeAllListeners();
    taken?.ref?.();
    return taken;
  };
  const release = () => take()?.close();
  const timer = setTimeout(release, HOLD_MS);
  // Neither keeps the program running. In the browser, for the online demo, nothing does.
  timer.unref?.();
  server.unref?.();
  return { port, take, release };
}

module.exports = { holdPort };
