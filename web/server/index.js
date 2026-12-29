// Starts the web server. The desktop app starts it in desktop/main.js.
const path = require('path');
const { defaults: coreDefaults, parseSettings, readEnvironment } = require('../../core');
const { createStore } = require('./config-store');
const { createWebServer } = require('./server');

const { PORT, HOST, ...env } = process.env; // of the web server, not of a printer
const { port } = parseSettings({ port: PORT || 4000 }, coreDefaults, { nameOf: () => 'PORT' });
const defaults = { ...coreDefaults, path: env.LABELS_PATH || '/tmp/labels' };
const store = createStore({
  file: path.join(env.CONFIG_DIR || __dirname, 'config.json'),
  defaults,
  firstPrinter: readEnvironment(env, defaults),
});
const { server, printers } = createWebServer({ store, labelaryUrl: env.LABELARY_URL, password: env.PASSWORD });

server.listen(port, '0.0.0.0', () => {
  console.log(`ZPL Printer Web Server running on http://0.0.0.0:${port}`);
  printers.startAll();
});

// Without this, Docker waits ten seconds before it stops the container
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    await printers.finish();
    process.exit();
  });
}
