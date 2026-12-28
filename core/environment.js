const { findProfile } = require('./profiles');

// Settings of a printer from environment variables, for Docker
const VARIABLES = {
  IS_ON: 'isOn',
  DENSITY: 'density',
  WIDTH: 'width',
  HEIGHT: 'height',
  UNIT: 'unit',
  SIZE_FROM_ZPL: 'sizeFromZpl',
  ROLL_SIZE: 'rollSize',
  SIMULATE_SPEED: 'simulateSpeed',
  LABEL_SENSOR: 'labelSensor',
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
  PROFILE: 'profile',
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

const UNITS = { in: '1', cm: '2', mm: '3' };

// A switch only changes with "true" or "false", any other setting unless it is empty
function readVariable(value, defaultValue) {
  if (typeof defaultValue === 'boolean') return defaultValue ? value !== 'false' : value === 'true';
  return value || defaultValue;
}

/** The settings with those replaced that have an environment variable. They count more than those of PROFILE. */
function readEnvironment(env, settings) {
  if (env.PROFILE && !findProfile(env.PROFILE)) throw new Error(`There is no profile ${env.PROFILE}`);
  settings = { ...settings, ...findProfile(env.PROFILE)?.settings };
  const result = { ...settings };
  for (const [name, setting] of Object.entries(VARIABLES)) {
    result[setting] = readVariable(env[name], settings[setting]);
  }
  if (env.ROLL_SIZE) result.labelsLeft = result.rollSize;
  result.unit = UNITS[result.unit] ?? result.unit;
  return result;
}

module.exports = { UNITS, readEnvironment };
