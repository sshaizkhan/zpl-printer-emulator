// Settings of a new printer, shared by the web, desktop and headless versions
module.exports = Object.freeze({
  isOn: false,
  density: '8', // dots per mm
  width: '4',
  height: '6',
  unit: '1', // 1 = inches, 2 = cm, 3 = mm, 4 = pixels
  sizeFromZpl: false, // ^PW and ^LL replace width and height
  rollSize: null, // labels on a full roll, null = endless
  labelsLeft: null, // on the current roll
  simulateSpeed: false, // printing takes as long as the label needs at the speed of ^PR
  labelSensor: false, // the next label waits until one is taken, or for a start signal, see label-sensor.js
  host: '0.0.0.0',
  port: '9100',
  keepTcpSocket: true,
  // Connection faults, only for TCP clients
  tcpDelay: 0, // ms before the printer handles what it received
  tcpNoReply: false,
  tcpDropAfter: 0, // bytes before a connection is reset, 0 = never
  // What the printer keeps at most, 0 = no limit
  maxPendingBytes: 100000000, // received over TCP and not handled yet, and the ZPL of waiting labels
  maxWaitingLabels: 100000, // with all their copies
  profile: 'generic', // see profiles.js
  // What the printer says it is
  model: 'ZPL-EMULATOR',
  firmware: 'V5.0.0',
  serialNumber: '', // empty: made from the port
  saveLabels: false,
  filetype: '3', // 1 = PNG, 2 = PDF, 3 = raw ZPL
  path: null,
  counter: 0,
  // ~HS status flags
  zplHeadOpen: false,
  zplPaperOut: false,
  zplRibbonOut: false,
  zplCutterFault: false,
  zplHeadTooHot: false,
  zplMotorOverheat: false,
  zplPrinterPaused: false,
  zplPaperJam: false,
  zplRewindFault: false,
  // ~HQES error flags
  disableHqes: false,
  hqesMediaOut: false,
  hqesRibbonOut: false,
  hqesHeadOpen: false,
  hqesCutterFault: false,
  hqesPrintheadOverTemp: false,
  hqesMotorOverTemp: false,
  hqesBadPrintheadElement: false,
  hqesPrintheadDetectionError: false,
  // ~HQES warning flags
  hqesMediaNearEnd: false,
  hqesNeedToCalibrateMedia: false,
  hqesReplacePrinthead: false,
  hqesCleanPrinthead: false,
});
