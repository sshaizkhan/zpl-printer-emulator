// Settings of a printer from environment variables, for Docker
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
  TCP_DELAY: 'tcpDelay',
  TCP_NO_REPLY: 'tcpNoReply',
  TCP_DROP_AFTER: 'tcpDropAfter',
  MAX_PENDING_BYTES: 'maxPendingBytes',
  MAX_WAITING_LABELS: 'maxWaitingLabels',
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
function readVariable(value, defaultValue) {
  if (typeof defaultValue === 'boolean') return defaultValue ? value !== 'false' : value === 'true';
  return value || defaultValue;
}

/** The settings with those replaced that have an environment variable. */
function readEnvironment(env, settings) {
  const result = { ...settings };
  for (const [name, setting] of Object.entries(VARIABLES)) {
    result[setting] = readVariable(env[name], settings[setting]);
  }
  return result;
}

module.exports = { readEnvironment };
