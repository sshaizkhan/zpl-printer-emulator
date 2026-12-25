#!/usr/bin/env node
/**
 * Desktop App Server Mode (Headless)
 * Runs the desktop app's TCP server functionality without Electron GUI
 */

const { VirtualPrinter, defaults, describeFaults } = require('./core');

// Load configs from environment or defaults
const configs = {
  ...defaults,
  isOn: process.env.IS_ON !== 'false',
  density: process.env.DENSITY || '8',
  width: process.env.WIDTH || '4',
  height: process.env.HEIGHT || '6',
  unit: process.env.UNIT || '1',
  host: process.env.HOST || '0.0.0.0',
  port: process.env.PORT || '9100',
  bufferSize: process.env.BUFFER_SIZE || '4096',
  keepTcpSocket: process.env.KEEP_TCP_SOCKET !== 'false',
  saveLabels: process.env.SAVE_LABELS === 'true',
  filetype: process.env.FILETYPE || '3',
  path: process.env.LABELS_PATH || '/app/labels',
  model: process.env.MODEL || defaults.model,
  firmware: process.env.FIRMWARE || defaults.firmware,
  serialNumber: process.env.SERIAL_NUMBER || defaults.serialNumber,
  // Status flags
  zplHeadOpen: process.env.ZPL_HEAD_OPEN === 'true',
  zplPaperOut: process.env.ZPL_PAPER_OUT === 'true',
  zplRibbonOut: process.env.ZPL_RIBBON_OUT === 'true',
  zplCutterFault: process.env.ZPL_CUTTER_FAULT === 'true',
  zplHeadTooHot: process.env.ZPL_HEAD_TOO_HOT === 'true',
  zplMotorOverheat: process.env.ZPL_MOTOR_OVERHEAT === 'true',
  zplPrinterPaused: process.env.ZPL_PRINTER_PAUSED === 'true',
  zplPaperJam: process.env.ZPL_PAPER_JAM === 'true',
  zplRewindFault: process.env.ZPL_REWIND_FAULT === 'true',
};

if (!configs.isOn) {
  console.log('Server is disabled (IS_ON=false)');
  process.exit(0);
}

// There is no display in headless mode, so labels are only processed when saved
const printer = new VirtualPrinter(configs, {
  display: false,
  labelaryUrl: process.env.LABELARY_URL,
});

printer.on('started', () => {
  console.log(`ZPL Printer Desktop Server started on ${configs.host}:${configs.port}`);
  console.log(`Configuration:`, {
    density: configs.density,
    width: configs.width,
    height: configs.height,
    unit: configs.unit,
    keepTcpSocket: configs.keepTcpSocket,
  });
});
printer.on('connected', (client) => console.log(`CONNECTED: ${client}`));
printer.on('disconnected', (client) => console.log(`DISCONNECTED: ${client}`));
printer.on('command', ({ command }) => console.log(`COMMAND: ${command}`));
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

// Graceful shutdown: finish the labels that are still being saved
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    console.log(`${signal} received, shutting down gracefully`);
    printer.stop();
    await printer.printing;
    process.exit(0);
  });
}
