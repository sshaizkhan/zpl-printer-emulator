const { parseSettings } = require('./settings');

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

// All that the web server reads
const SERVER_VARIABLES = [...Object.keys(VARIABLES), 'CONFIG_DIR', 'LABELARY_URL', 'PASSWORD'];

const UNITS = { in: '1', cm: '2', mm: '3' };

/**
 * The settings with those replaced that have an environment variable. They count more than those of PROFILE. One that
 * is empty counts as not set. Throws if a value is not valid.
 */
function readEnvironment(env, settings) {
  const given = Object.entries(VARIABLES).filter(([name]) => env[name]);
  const changes = Object.fromEntries(given.map(([name, setting]) => [setting, env[name]]));
  if (Object.hasOwn(UNITS, changes.unit)) changes.unit = UNITS[changes.unit];
  const nameOf = (setting) => Object.keys(VARIABLES).find((name) => VARIABLES[name] === setting);
  const result = { ...settings, ...parseSettings(changes, settings, { nameOf }) };
  if (env.ROLL_SIZE) result.labelsLeft = result.rollSize;
  return result;
}

module.exports = { SERVER_VARIABLES, UNITS, VARIABLES, readEnvironment };
