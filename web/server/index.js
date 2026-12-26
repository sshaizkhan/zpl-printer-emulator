// Starts the web server. The desktop app starts it in desktop/main.js.
const path = require('path');
const { createStore } = require('./config-store');
const { createWebServer } = require('./server');

const PORT = process.env.PORT || 4000;
const store = createStore({
  file: path.join(process.env.CONFIG_DIR || __dirname, 'config.json'),
  defaults: { path: '/tmp/labels' },
});
const { server, printers } = createWebServer({ store, labelaryUrl: process.env.LABELARY_URL });

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ZPL Printer Web Server running on http://0.0.0.0:${PORT}`);
  printers.startAll();
});
