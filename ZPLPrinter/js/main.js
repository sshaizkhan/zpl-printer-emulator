import { initDesignerTab } from './designer-tab.js';
import { initDialogs } from './dialogs.js';
import { find } from './dom.js';
import { activePrinter, addPrinter, loadPrinters, setActivePrinter } from './printers.js';
import { showPrinter } from './printer-tabs.js';

const { version } = require('../package.json');

const header = find('#app-window');
window.addEventListener('focus', () => header.classList.remove('is-blurred'));
window.addEventListener('blur', () => header.classList.add('is-blurred'));

find('#app-version').textContent = `v${version}`;
find('#btn-close').addEventListener('click', () => window.close());
find('#btn-add-printer').addEventListener('click', () => {
  const printer = addPrinter();
  showPrinter(printer);
  setActivePrinter(printer);
});

initDialogs();
initDesignerTab();
loadPrinters().forEach(showPrinter);
setActivePrinter(activePrinter());
