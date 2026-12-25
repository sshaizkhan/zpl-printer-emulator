const http = require('http');
const path = require('path');
const cors = require('cors');
const express = require('express');
const { Server: SocketServer } = require('socket.io');
const { createApi } = require('./api');
const { Printers } = require('./printers');

const PORT = process.env.PORT || 4000;
const LABELARY_URL = process.env.LABELARY_URL; // unset: labels are rendered offline
const CLIENT = path.join(__dirname, '..', 'client', 'dist'); // exists after `npm run build`
const LICENSES = path.join(__dirname, '..', '..', 'licenses');

const app = express();
const server = http.createServer(app);
const io = new SocketServer(server, { cors: { origin: '*' } });
const printers = new Printers({
  broadcast: (name, data) => io.emit(name, data),
  labelaryUrl: LABELARY_URL,
});

app.use(cors());
app.use('/api', createApi(printers, { labelaryUrl: LABELARY_URL }));
app.use(express.static(CLIENT));
app.use('/licenses', express.static(LICENSES)); // of the code and fonts in the client

io.on('connection', (socket) => socket.emit('printers-state', printers.snapshot()));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ZPL Printer Web Server running on http://0.0.0.0:${PORT}`);
  printers.startAll();
});
