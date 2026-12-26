#!/usr/bin/env node
// Headless mode: one printer without a user interface, set up with environment variables
const { VirtualPrinter, defaults, describeFaults } = require('./core');

const { env } = process;

// Settings that differ from core/defaults.js. The labels path is that of the Docker image.
const DEFAULTS = { ...defaults, isOn: true, path: '/app/labels' };

const VARIABLES = {
  IS_ON: 'isOn',
  DENSITY: 'density',
  WIDTH: 'width',
  HEIGHT: 'height',
  UNIT: 'unit',
  SIZE_FROM_ZPL: 'sizeFromZpl',
  HOST: 'host',
  PORT: 'port',
  KEEP_TCP_SOCKET: 'keepTcpSocket',
  SAVE_LABELS: 'saveLabels',
  FILETYPE: 'filetype',
  LABELS_PATH: 'path',
  MODEL: 'model',
  FIRMWARE: 'firmware',
  SERIAL_NUMBER: 'serialNumber',
  ZPL_HEAD_OPEN: 'zplHeadOpen',
  ZPL_PAPER_OUT: 'zplPaperOut',
  ZPL_RIBBON_OUT: 'zplRibbonOut',
  ZPL_CUTTER_FAULT: 'zplCutterFault',
  ZPL_HEAD_TOO_HOT: 'zplHeadTooHot',
  ZPL_MOTOR_OVERHEAT: 'zplMotorOverheat',
  ZPL_PRINTER_PAUSED: 'zplPrinterPaused',
  ZPL_PAPER_JAM: 'zplPaperJam',
  ZPL_REWIND_FAULT: 'zplRewindFault',
};

// A switch only changes with "true" or "false", any other setting unless it is empty
function readVariable(name, defaultValue) {
  const value = env[name];
  if (typeof defaultValue === 'boolean') return defaultValue ? value !== 'false' : value === 'true';
  return value || defaultValue;
}

const configs = { ...DEFAULTS };
for (const [name, setting] of Object.entries(VARIABLES)) configs[setting] = readVariable(name, DEFAULTS[setting]);

if (!configs.isOn) {
  console.log('Server is disabled (IS_ON=false)');
  process.exit(0);
}

// There is no display, so labels are only processed when they are saved
const printer = new VirtualPrinter(configs, { display: false, labelaryUrl: env.LABELARY_URL });

printer.on('started', () => {
  const { host, port, density, width, height, unit, keepTcpSocket } = configs;
  console.log(`ZPL Printer Desktop Server started on ${host}:${port}`);
  console.log('Configuration:', { density, width, height, unit, keepTcpSocket });
});
printer.on('connected', (client) => console.log(`CONNECTED: ${client}`));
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

// Finish the labels that are still being saved
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    console.log(`${signal} received, shutting down`);
    printer.stop();
    await printer.printing;
    process.exit(0);
  });
}
