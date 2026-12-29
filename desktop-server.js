#!/usr/bin/env node
// Headless mode: one printer without a user interface, set up with environment variables
const path = require('path');
const { setTimeout } = require('timers/promises');
const {
  PrinterFiles,
  StoredFiles,
  VirtualPrinter,
  WaitingLabels,
  defaults,
  describeFaults,
  isTruthy,
  readEnvironment,
} = require('./core');

const { env } = process;

const PATIENCE_MS = 5000; // Docker ends a program ten seconds after it has asked it to stop

// Settings that differ from core/defaults.js. The labels path is that of the Docker image.
const DEFAULTS = { ...defaults, isOn: true, path: '/app/labels' };
const configs = readEnvironment(env, DEFAULTS);

if (!configs.isOn) {
  console.log('Server is disabled (IS_ON=false)');
  process.exit(0);
}

// What is on drive E: and labels that wait survive a restart. The first printer of the web server has the
// same ID and folders, so both can use the same CONFIG_DIR one after the other.
const ID = 'printer-1';
const folder = env.CONFIG_DIR || __dirname;
const rollStore = new PrinterFiles(path.join(folder, 'roll'), { what: 'roll', delay: 200 });
const store = new StoredFiles(path.join(folder, 'stored-files'));
const labelStore = new WaitingLabels(path.join(folder, 'waiting-labels'));
const files = store.load(ID);
const waiting = labelStore.load(ID);

// A restart does not add paper, but another ROLL_SIZE is a new roll
const roll = rollStore.load(ID)?.[0];
if (roll?.rollSize === configs.rollSize && Number.isInteger(roll.labelsLeft)) configs.labelsLeft = roll.labelsLeft;
const saveRoll = () => {
  const { rollSize, labelsLeft } = configs;
  rollStore.save(ID, () => (rollSize === null ? [] : [{ rollSize, labelsLeft }]));
};
saveRoll();

// There is no display, so labels are only processed when they are saved
const printer = new VirtualPrinter(configs, { display: false, labelaryUrl: env.LABELARY_URL, files, waiting });
printer.on('files-changed', () => store.save(ID, () => printer.storedFiles));
printer.on('config-changed', saveRoll);
printer.on('waiting-changed', (hasLabels) => labelStore.save(ID, () => (hasLabels ? printer.waitingLabels : [])));

printer.on('started', () => {
  const { host, port, density, width, height, unit, keepTcpSocket } = configs;
  console.log(`ZPL Printer Desktop Server started on ${host}:${port}`);
  console.log('Configuration:', { density, width, height, unit, keepTcpSocket });
  if (files.length)
    console.log(
      `Stored files: ${files.map(({ drive, name, extension }) => `${drive}:${name}.${extension}`).join(', ')}`
    );
  if (waiting.length) console.log(`Labels from before the restart: ${printer.status.waiting}`);
  printer.update();
});
printer.on('connected', (client) => console.log(`CONNECTED: ${client}`));
printer.on('dropped', ({ client, bytes }) => console.log(`DROPPED: ${client} after ${bytes} bytes`));
printer.on('disconnected', (client) => console.log(`DISCONNECTED: ${client}`));
printer.on('command', ({ command, message }) => console.log(`COMMAND: ${command}${message ? `: ${message}` : ''}`));
printer.on('render-error', (err) => console.error('NOT PRINTED:', err.message));
let isHeld = false;
printer.on('status', ({ waiting, heldBy }) => {
  if (heldBy.length) console.log(`HELD: ${waiting} label(s) waiting, ${describeFaults(heldBy)}`);
  else if (isHeld) console.log('PRINTING RESUMED');
  isHeld = heldBy.length > 0;
});
printer.on('saved', ({ fileName }) => console.log(`Label ${fileName} saved`));
printer.on('save-error', (err) => console.error('Save error:', err.message));
printer.on('server-error', (err) => {
  console.error('Server error:', err.message);
  process.exit(1);
});

printer.start();

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    console.log(`${signal} received, shutting down`);
    printer.stopReceiving();
    // Print what does not take long, because nobody may start it again. The next start prints the rest.
    if (!isTruthy(configs.simulateSpeed)) await Promise.race([printer.printing, setTimeout(PATIENCE_MS)]);
    await printer.finish();
    await Promise.all([store, labelStore, rollStore].map((files) => files.finish()));
    process.exit(0);
  });
}
