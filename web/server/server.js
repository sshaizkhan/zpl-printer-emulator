const http = require('http');
const path = require('path');
const cors = require('cors');
const express = require('express');
const { Server: SocketServer } = require('socket.io');
const { createApi } = require('./api');
const { playExamples } = require('./example-settings');
const { Login } = require('./login');
const { Printers } = require('./printers');
const { ignoreOtherUpgrades } = require('./upgrades');

const CLIENT = path.join(__dirname, '..', 'client', 'dist'); // exists after `npm run build`
const LICENSES = path.join(__dirname, '..', '..', 'licenses');

/**
 * The web server with its printers. The caller makes it listen, and starts the printers.
 * - store: keeps the settings, stored files and waiting labels of the printers, see config-store.js
 * - labelaryUrl: unset to render labels offline
 * - client: folder with the built web client
 * - licenses: folder with the licences of the code and fonts in the client
 * - key: only answer requests that have it in the header X-App-Key
 * - password: people and programs need it to use the API and the labels, see login.js
 * - sessionMs: how long a browser stays logged in
 * Without a key and a password, everybody can use the server.
 */
function createWebServer({ store, labelaryUrl, client = CLIENT, licenses = LICENSES, key, password, sessionMs }) {
  const app = express();
  const server = http.createServer(app);
  const login = new Login(password, { sessionMs, onEnd: (session) => io.in(session).disconnectSockets(true) });
  const isPublic = !key && !password;
  const isAllowed = ({ headers }) => !key || headers['x-app-key'] === key;
  const mayConnect = (req) => {
    try {
      login.check(req);
      return isAllowed(req);
    } catch {
      return false;
    }
  };
  const io = new SocketServer(server, {
    cors: isPublic ? { origin: '*' } : undefined,
    allowRequest: (req, answer) => answer(null, mayConnect(req)),
    destroyUpgrade: false, // left to ignoreOtherUpgrades()
  });
  ignoreOtherUpgrades(server, io.path());
  const printers = new Printers({ store, labelaryUrl, broadcast: (name, data) => io.emit(name, data) });

  app.use((req, res, next) => (isAllowed(req) ? next() : res.status(403).json({ error: 'Not allowed' })));
  if (isPublic) app.use(cors());
  app.use('/api', createApi(printers, { labelaryUrl, login }));
  app.use(express.static(client));
  app.use('/licenses', express.static(licenses));

  io.on('connection', (socket) => {
    if (!mayConnect(socket.request)) return socket.disconnect(true); // logged out in the meantime
    const session = login.sessionOf(socket.request);
    if (session) socket.join(session); // so that it ends with the session
    playExamples(socket, printers);
    socket.emit('printers-state', printers.snapshot());
  });
  return { server, printers };
}

module.exports = { createWebServer };
