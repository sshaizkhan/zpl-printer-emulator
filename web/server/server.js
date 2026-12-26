const http = require('http');
const path = require('path');
const cors = require('cors');
const express = require('express');
const { Server: SocketServer } = require('socket.io');
const { createApi } = require('./api');
const { Printers } = require('./printers');

const CLIENT = path.join(__dirname, '..', 'client', 'dist'); // exists after `npm run build`
const LICENSES = path.join(__dirname, '..', '..', 'licenses');

/**
 * The web server with its printers. The caller makes it listen, and starts the printers.
 * - store: keeps the settings of the printers, see config-store.js
 * - labelaryUrl: unset to render labels offline
 * - licenses: folder with the licences of the code and fonts in the client
 * - key: only answer requests that have it in the header X-App-Key. Without one, everybody can use the server.
 */
function createWebServer({ store, labelaryUrl, licenses = LICENSES, key }) {
  const app = express();
  const server = http.createServer(app);
  const isAllowed = ({ headers }) => !key || headers['x-app-key'] === key;
  const io = new SocketServer(server, {
    cors: key ? undefined : { origin: '*' },
    allowRequest: (req, answer) => answer(null, isAllowed(req)),
  });
  const printers = new Printers({ store, labelaryUrl, broadcast: (name, data) => io.emit(name, data) });

  app.use((req, res, next) => (isAllowed(req) ? next() : res.status(403).json({ error: 'Not allowed' })));
  if (!key) app.use(cors());
  app.use('/api', createApi(printers, { labelaryUrl }));
  app.use(express.static(CLIENT));
  app.use('/licenses', express.static(licenses));

  io.on('connection', (socket) => socket.emit('printers-state', printers.snapshot()));
  return { server, printers };
}

module.exports = { createWebServer };
