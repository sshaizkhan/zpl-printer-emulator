/**
 * What the printer tells about itself. The layouts follow the examples in Zebra's
 * programming guide; every reply reads the same settings, so they agree with each other.
 */
const defaults = require('./defaults');
const { isTruthy } = require('./faults');
const { labelSize, dpi } = require('./render');

const RAM_KB = { total: 8192, free: 6144 };
const FLASH_BYTES_FREE = 65536000;
const FILES = { E: [['TT0003M_', 'FNT', 169188]] }; // the only font that is not built in
const DRIVES = { R: 'RAM', E: 'ONBOARD FLASH', B: 'MEMORY CARD', A: 'MEMORY CARD', Z: 'INTERNAL' };

// ~WC and ~WD print on a real printer, so these replies are only samples
const SAMPLE_CONFIGURATION = '^XA^MMT^PR5,5,5^MD0^LH0,0^JMA^XZ';
const SAMPLE_DIRECTORY = '\x02R:FILE1.ZPL,1024\r\nR:LABEL.ZPL,512\r\nR:LOGO.GRF,8192\r\n\x03\r\n';

// Lines between STX and ETX
const frame = (lines) => `\x02${lines.join('\r\n')}\x03`;
// A label at the start of a line and a value that ends at column 33
const row = (label, value) => label + String(value).padStart(33 - label.length);

function identity({ model, firmware, serialNumber, port }) {
  return {
    model: model || defaults.model,
    firmware: firmware || defaults.firmware,
    // Printers must not share a number, so it follows the port unless one is set
    serial: serialNumber || `EMU${String(port).padStart(8, '0')}`,
    mac: `02:00:00:00:${(parseInt(port, 10) || 0)
      .toString(16)
      .padStart(4, '0')
      .replace(/(..)(..)/, '$1:$2')}`,
  };
}

function labelDots(configs) {
  const { width, height } = labelSize(configs);
  const dots = (inches) => Math.floor(inches * dpi(configs.density));
  return { width: dots(width), height: dots(height) };
}

// The three lines of ~HS, without framing. get reads an SGD setting.
function hostStatus(configs, get, waiting) {
  const flag = (key) => (isTruthy(configs[key]) ? '1' : '0');
  const digits = (value, length) => String(Math.min(value, 10 ** length - 1)).padStart(length, '0');
  const thermalTransfer = get('ezpl.print_method') === 'thermal trans' ? 1 : 0;
  const continuousMedia = get('ezpl.media_type') === 'continuous' ? 1 : 0;
  const lines = [
    [
      '030', // communication settings
      flag('zplPaperOut'),
      flag('zplPrinterPaused'),
      digits(labelDots(configs).height, 4), // label length
      digits(waiting, 3), // formats in the receive buffer
      '0', // buffer full
      '0', // communication diagnostics mode
      '0', // partial format
      '000', // unused
      '0', // corrupt RAM
      '0', // under temperature
      flag('zplHeadTooHot'), // over temperature
    ],
    [
      digits(continuousMedia * 128 + thermalTransfer, 3), // function settings, a bit field
      '0', // unused
      flag('zplHeadOpen'),
      flag('zplRibbonOut'),
      thermalTransfer,
      '2', // print mode: tear-off
      '0', // print width mode
      '0', // label waiting
      '00000000', // labels remaining in the batch
      '1', // format while printing, always 1
      '000', // graphics stored
    ],
    [
      '0000', // password
      '0', // static RAM installed
    ],
  ];
  return lines.map((fields) => fields.join(','));
}

// ~HI, without framing
function hostIdentification(configs) {
  const { model, firmware } = identity(configs);
  return `${model},${firmware},${configs.density},${RAM_KB.total}KB`;
}

// ~HM: installed RAM, the most that can be free, and what is free now, in KB
function memory() {
  const kb = (value) => String(value).padStart(4, '0');
  return frame([[RAM_KB.total, RAM_KB.free, RAM_KB.free].map(kb).join(',')]) + '\r\n';
}

// ~HQ, except ~HQES. Returns null for a report that does not exist.
function hostQuery(type, configs, { labels, inches }) {
  const { model, firmware, serial, mac } = identity(configs);
  const printed = `${Math.round(inches)} "`;
  const reports = {
    HA: ['MAC ADDRESS', mac],
    JT: ['PRINT HEAD TEST RESULTS', '0,A,0000,0000,0000'],
    MA: [
      'MAINTENANCE ALERT SETTINGS',
      row('HEAD REPLACEMENT INTERVAL:', '1 km'),
      row('HEAD REPLACEMENT FREQUENCY:', '0 M'),
      row('HEAD CLEANING INTERVAL:', '0 M'),
      row('HEAD CLEANING FREQUENCY:', '0 M'),
      row('PRINT REPLACEMENT ALERT:', 'NO'),
      row('PRINT CLEANING ALERT:', 'NO'),
      row('UNITS:', 'I'),
    ],
    MI: ['MAINTENANCE ALERT MESSAGES', 'CLEAN: PLEASE CLEAN PRINT HEAD', 'REPLACE: PLEASE REPLACE PRINT HEAD'],
    OD: [
      'PRINT METERS',
      row('TOTAL NONRESETTABLE:', printed),
      row('USER RESETTABLE CNTR1:', printed),
      row('USER RESETTABLE CNTR2:', printed),
    ],
    PH: [`LAST CLEANED: ${printed}`, 'HEAD LIFE HISTORY', '#   DISTANCE', `1: ${printed.padStart(12)}`],
    PP: ['PLUG AND PLAY MESSAGES', 'MFG: Zebra Technologies', 'CMD: ZPL', `MDL: ${model}`],
    SN: ['SERIAL NUMBER', serial],
    UI: ['USB INFORMATION', row('PID:', '0000'), row('RELEASE VERSION:', firmware.replace(/^V/i, ''))],
  };
  return reports[type] ? frame(reports[type]) : null;
}

// ^HH: value on the left, name on the right. get reads an SGD setting.
function configuration(configs, get) {
  const { firmware, serial, mac } = identity(configs);
  const { width, height } = labelDots(configs);
  const lines = [
    [`+${get('print.tone')}`, 'DARKNESS'],
    [`${get('media.speed')} IPS`, 'PRINT SPEED'],
    ['+000', 'TEAR OFF'],
    [get('media.printmode').toUpperCase(), 'PRINT MODE'],
    [get('ezpl.media_type').toUpperCase(), 'MEDIA TYPE'],
    [get('ezpl.print_method').toUpperCase(), 'PRINT METHOD'],
    [width, 'PRINT WIDTH'],
    [height, 'LABEL LENGTH'],
    ['NONE', 'PROTOCOL'],
    ['NORMAL MODE', 'COMMUNICATIONS'],
    ['<~>  7EH', 'CONTROL PREFIX'],
    ['<^>  5EH', 'FORMAT PREFIX'],
    ['<,>  2CH', 'DELIMITER CHAR'],
    ['ZPL II', 'ZPL MODE'],
    ['NO MOTION', 'MEDIA POWER UP'],
    ['NO MOTION', 'HEAD CLOSE'],
    ['DEFAULT', 'BACKFEED'],
    ['+000', 'LABEL TOP'],
    ['+0000', 'LEFT POSITION'],
    [`${width} ${configs.density}/MM FULL`, 'RESOLUTION'],
    [`${firmware} <-`, 'FIRMWARE'],
    [`${RAM_KB.total}k`.padEnd(17, '.') + 'R: ', 'RAM'],
    [`${FLASH_BYTES_FREE / 1024}k`.padEnd(17, '.') + 'E: ', 'ONBOARD FLASH'],
    [serial, 'SERIAL NUMBER'],
    [mac, 'MAC ADDRESS'],
  ];
  return frame(['', ...lines.map(([value, name]) => `  ${String(value).padEnd(20)}${name}`), '']);
}

// ^HWd:o.x: a line per file. Downloaded files are not kept, so most drives are empty.
function directory(parameters) {
  const [, drive = 'R', name = '*', extension = '*'] = /^\s*(?:([A-Z]):)?([^.,\s]+)?(?:\.([^,\s]+))?/i.exec(
    parameters.toUpperCase()
  );
  const matches = (pattern, text) =>
    new RegExp(
      `^${pattern
        .replace(/[^*?\w]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.')}$`
    ).test(text);
  const files = (FILES[drive] || []).filter((file) => matches(name, file[0]) && matches(extension, file[1]));
  const free = { R: RAM_KB.free * 1024, E: FLASH_BYTES_FREE }[drive] || 0;
  return frame([
    '',
    `- DIR ${drive}:${name}.${extension}`,
    ...files.map(
      ([file, ext, size]) => `* ${drive}:${file.padEnd(8)}.${ext}  ${String(size).padStart(6)}  ${''.padEnd(3)}`
    ),
    '',
    `-${String(free).padStart(10)} bytes free ${drive}: ${DRIVES[drive] || 'UNKNOWN'}`,
    '',
  ]);
}

module.exports = {
  RAM_KB,
  FLASH_BYTES_FREE,
  SAMPLE_CONFIGURATION,
  SAMPLE_DIRECTORY,
  identity,
  labelDots,
  frame,
  hostStatus,
  hostIdentification,
  memory,
  hostQuery,
  configuration,
  directory,
};
