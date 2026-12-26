// Starts the web server. The desktop app starts it in desktop/main.js.
const path = require('path');
const { defaults: coreDefaults, readEnvironment } = require('../../core');
const { createStore } = require('./config-store');
const { createWebServer } = require('./server');

const { PORT = 4000, HOST, ...env } = process.env; // of the web server, not of a printer
const defaults = { ...coreDefaults, path: env.LABELS_PATH || '/tmp/labels' };
const store = createStore({
  file: path.join(env.CONFIG_DIR || __dirname, 'config.json'),
  defaults,
  firstPrinter: readEnvironment(env, defaults),
});
const { server, printers } = createWebServer({ store, labelaryUrl: env.LABELARY_URL, password: env.PASSWORD });

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ZPL Printer Web Server running on http://0.0.0.0:${PORT}`);
  printers.startAll();
});

// Without this, Docker waits ten seconds before it stops the container
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    await store.files.saving;
    process.exit();
  });
}
