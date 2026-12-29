/**
 * Java's HttpClient, among others, asks for HTTP/2 in its first request (Upgrade: h2c). A server may ignore
 * that and answer as usual, but Node.js closes the connection once something listens for upgrades, as
 * Socket.IO does. So handle such a request again, without the headers that ask.
 */
function ignoreOtherUpgrades(server, webSocketPath) {
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {}); // the client is gone. Without a listener, the server would end
    if (req.headers.upgrade.toLowerCase() === 'websocket') {
      if (!req.url.startsWith(`${webSocketPath}/`)) socket.destroy();
      return;
    }
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const [name, value] = req.rawHeaders.slice(i, i + 2);
      if (!/^(upgrade|connection|http2-settings)$/i.test(name)) lines.push(`${name}: ${value}`);
    }
    socket.unshift(Buffer.concat([Buffer.from(`${lines.join('\r\n')}\r\n\r\n`, 'latin1'), head]));
    server.emit('connection', socket);
  });
}

module.exports = { ignoreOtherUpgrades };
