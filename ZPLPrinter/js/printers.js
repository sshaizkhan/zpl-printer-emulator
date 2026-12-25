/** The printers of the app. Their settings are kept in localStorage. */
const { ipcRenderer } = require('electron');
const { VirtualPrinter, defaults, isTruthy, newPrinter } = require('../core');

let printers = []; // VirtualPrinter objects
let activeId = localStorage.getItem('activePrinterId');

const allSettings = () => printers.map((printer) => printer.configs);

export const activePrinter = () => printers.find((printer) => printer.configs.id === activeId) ?? printers[0];

export function setActivePrinter(printer) {
  activeId = printer.configs.id;
  localStorage.setItem('activePrinterId', activeId);
  settingsChanged();
}

/** Calls listener when the settings of the active printer may be different. */
export const onSettingsChanged = (listener) => document.addEventListener('settings-changed', listener);
const settingsChanged = () => document.dispatchEvent(new Event('settings-changed'));

function save() {
  localStorage.setItem('printers', JSON.stringify(allSettings()));
}

function createPrinter(settings) {
  const printer = new VirtualPrinter(settings, { render });
  printer.on('config-changed', save);
  return printer;
}

/** Render ZPL as an image. This happens in the main process, see main.js of the app. */
export async function render(zpl, { density, width, height, unit }, options) {
  const { image, error } = await ipcRenderer.invoke('render', zpl, { density, width, height, unit }, options);
  if (error) throw new Error(error);
  return image;
}

/** Restore the saved printers, or create the first one. */
export function loadPrinters() {
  const saved = JSON.parse(localStorage.getItem('printers')) ?? [];
  if (saved.length === 0) saved.push({ ...newPrinter([], { isOn: true }), ...takeLegacySettings() });
  printers = saved.map((settings) => createPrinter({ ...defaults, ...settings }));
  save();
  return printers;
}

// Before the app had several printers, each setting was an item of localStorage
function takeLegacySettings() {
  const names = Object.keys(defaults).filter((name) => localStorage.getItem(name) !== null);
  const settings = Object.fromEntries(names.map((name) => [name, localStorage.getItem(name)]));
  names.forEach((name) => localStorage.removeItem(name));
  return settings;
}

export function addPrinter() {
  const printer = createPrinter(newPrinter(allSettings()));
  printers.push(printer);
  save();
  return printer;
}

export function removePrinter(printer) {
  printer.remove();
  printers = printers.filter((other) => other !== printer);
  save();
}

/** Turn a printer on or off. It stays like that when the app is started again. */
export function setPower(printer, isOn) {
  printer.configs.isOn = isOn;
  save();
  if (isOn) printer.start();
  else printer.stop();
}

export const isOn = (printer) => isTruthy(printer.configs.isOn);

/** Change some settings. A printer that is running moves to a new host or port. */
export function configure(printer, changes) {
  const restart = printer.running && ('host' in changes || 'port' in changes);
  Object.assign(printer.configs, changes);
  save();
  if (restart) {
    printer.stop();
    printer.start();
  }
  printer.update();
  settingsChanged();
}
