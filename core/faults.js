// Settings come from forms, localStorage and JSON, so flags may be strings
const isTruthy = (val) => [1, '1', true, 'true'].includes(val);

// Settings that stop a printer from printing, and how to describe them
const HOLDING = {
  zplPrinterPaused: 'paused',
  zplPaperOut: 'paper out',
  zplHeadOpen: 'head open',
  zplRibbonOut: 'ribbon out',
  zplPaperJam: 'paper jam',
  zplCutterFault: 'cutter fault',
  zplHeadTooHot: 'printhead too hot',
  zplMotorOverheat: 'motor too hot',
  zplRewindFault: 'rewind fault',
  hqesMediaOut: 'paper out',
  hqesRibbonOut: 'ribbon out',
  hqesHeadOpen: 'head open',
  hqesCutterFault: 'cutter fault',
  hqesPrintheadOverTemp: 'printhead too hot',
  hqesMotorOverTemp: 'motor too hot',
};

// The active settings that stop the printer, e.g. ['zplPaperOut']
const heldBy = (configs) => Object.keys(HOLDING).filter((key) => isTruthy(configs[key]));

// The same as text, e.g. 'paper out, head open'
const describe = (keys) => [...new Set(keys.map((key) => HOLDING[key]))].join(', ');

module.exports = { isTruthy, heldBy, describe };
