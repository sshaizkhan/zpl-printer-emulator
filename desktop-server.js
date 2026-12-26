#!/usr/bin/env node
// Headless mode: one printer without a user interface, set up with environment variables
const path = require('path');
const { StoredFiles, VirtualPrinter, defaults, describeFaults, readEnvironment } = require('./core');

const { env } = process;

// Settings that differ from core/defaults.js. The labels path is that of the Docker image.
const DEFAULTS = { ...defaults, isOn: true, path: '/app/labels' };
const configs = readEnvironment(env, DEFAULTS);

if (!configs.isOn) {
  console.log('Server is disabled (IS_ON=false)');
  process.exit(0);
}

// What is on drive E: survives a restart. The first printer of the web server has the same ID and folder,
// so both can use the same CONFIG_DIR one after the other.
const ID = 'printer-1';
const store = new StoredFiles(path.join(env.CONFIG_DIR || __dirname, 'stored-files'));
const files = store.load(ID);

// There is no display, so labels are only processed when they are saved
const printer = new VirtualPrinter(configs, { display: false, labelaryUrl: env.LABELARY_URL, files });
printer.on('files-changed', () => store.save(ID, () => printer.storedFiles));

printer.on('started', () => {
  const { host, port, density, width, height, unit, keepTcpSocket } = configs;
  console.log(`ZPL Printer Desktop Server started on ${host}:${port}`);
  console.log('Configuration:', { density, width, height, unit, keepTcpSocket });
  if (files.length)
    console.log(
      `Stored files: ${files.map(({ drive, name, extension }) => `${drive}:${name}.${extension}`).join(', ')}`
    );
});
printer.on('connected', (client) => console.log(`CONNECTED: ${client}`));
printer.on('dropped', ({ client, bytes }) => console.log(`DROPPED: ${client} after ${bytes} bytes`));
printer.on('disconnected', (client) => console.log(`DISCONNECTED: ${client}`));
printer.on('command', ({ command, message }) => console.log(`COMMAND: ${command}${message ? `: ${message}` : ''}`));
printer.on('render-error', (err) => console.error('NOT PRINTED:', err.message));
printer.on('status', ({ waiting, heldBy }) => {
  console.log(heldBy.length ? `HELD: ${waiting} label(s) waiting, ${describeFaults(heldBy)}` : 'PRINTING RESUMED');
});
printer.on('saved', ({ fileName }) => console.log(`Label ${fileName} saved`));
printer.on('save-error', (err) => console.error('Save error:', err.message));
printer.on('server-error', (err) => {
  console.error('Server error:', err.message);
  process.exit(1);
});

printer.start();

// Finish the labels and stored files that are still being saved
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    console.log(`${signal} received, shutting down`);
    printer.stop();
    await printer.printing;
    await store.saving;
    process.exit(0);
  });
}
