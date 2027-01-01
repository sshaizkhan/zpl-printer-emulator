/** The faults that a printer can have. Those with two settings are in the replies to both ~HS and ~HQES. */
const FAULTS = {
  paper_out: ['zplPaperOut', 'hqesMediaOut'],
  head_open: ['zplHeadOpen', 'hqesHeadOpen'],
  paused: ['zplPrinterPaused'],
  ribbon_out: ['zplRibbonOut', 'hqesRibbonOut'],
  paper_jam: ['zplPaperJam'],
  cutter_fault: ['zplCutterFault', 'hqesCutterFault'],
  head_too_hot: ['zplHeadTooHot', 'hqesPrintheadOverTemp'],
  motor_too_hot: ['zplMotorOverheat', 'hqesMotorOverTemp'],
  rewind_fault: ['zplRewindFault'],
  no_reply: ['tcpNoReply'], // it prints, but answers nothing over TCP
};

export const FAULT_NAMES = Object.keys(FAULTS);
/** What can hold a label. */
export const HOLDS = [...FAULT_NAMES.filter((name) => name !== 'no_reply'), 'roll_empty'];

/** The settings that turn a fault on or off. */
export const settingsOf = (fault, isOn) => Object.fromEntries(FAULTS[fault].map((key) => [key, isOn]));

export const activeFaults = (configs) => FAULT_NAMES.filter((name) => FAULTS[name].some((key) => configs[key]));

/** What VirtualPrinter calls heldBy, with the names from above. */
export const toHolds = (keys) => {
  const nameOf = (key) =>
    key === 'labelsLeft' ? 'roll_empty' : FAULT_NAMES.find((name) => FAULTS[name].includes(key));
  return [...new Set(keys.map(nameOf))];
};
