import { confirmAction, openErrorsDialog, openSettingsDialog, openTestDialog } from './dialogs.js';
import { create, find, fromTemplate } from './dom.js';
import { notify } from './notify.js';
import { activePrinter, isOn, onSettingsChanged, removePrinter, setActivePrinter, setPower } from './printers.js';

const { describeFaults } = require('../core');

const LABEL_WIDTH = 386; // pixels

/** Add the tab of a printer, and start the printer if it is on. The tab opens with setActivePrinter(). */
export function showPrinter(printer) {
  const { configs } = printer;
  const tab = fromTemplate('printer-tab');
  const pane = fromTemplate('printer-pane');
  const labels = find('.labels', pane);
  const on = find('.printer-on', pane);
  const off = find('.printer-off', pane);

  // Radio buttons need names and IDs that are different for each printer
  for (const input of [on, off]) {
    input.name = `power-${configs.id}`;
    input.id = `${input.value}-${configs.id}`;
    input.nextElementSibling.htmlFor = input.id;
  }

  const showSettings = () => {
    find('.printer-name', tab).textContent = configs.name;
    find('.printer-port', tab).textContent = configs.port;
    const active = activePrinter() === printer;
    find('.nav-link', tab).classList.toggle('active', active);
    pane.classList.toggle('active', active);
    pane.classList.toggle('show', active);
  };
  const showPower = () => {
    find('.printer-status-dot', tab).classList.toggle('running', printer.running);
    (printer.running ? on : off).checked = true;
  };

  const remove = async () => {
    const question = `Remove printer "${configs.name}"? This will stop its server and clear its labels.`;
    if (!(await confirmAction(question, 'Remove Printer'))) return;
    removePrinter(printer);
    tab.remove();
    pane.remove();
    setActivePrinter(activePrinter());
  };
  const removeLabels = async () => {
    const count = labels.childElementCount;
    if (count === 0) return notify('No labels to remove.', { type: 'info' });
    const description = `${count} ZPL label${count === 1 ? '' : 's'}`;
    if (!(await confirmAction(`Remove ${description}?`, 'Remove Labels'))) return;
    labels.replaceChildren();
    notify(`${description} removed.`, { type: 'info', icon: 'trash' });
  };

  find('.nav-link', tab).addEventListener('click', () => setActivePrinter(printer));
  find('.printer-remove', tab).addEventListener('click', remove);
  find('.btn-test', pane).addEventListener('click', openTestDialog);
  find('.btn-errors', pane).addEventListener('click', openErrorsDialog);
  find('.btn-settings', pane).addEventListener('click', openSettingsDialog);
  find('.btn-remove-labels', pane).addEventListener('click', removeLabels);
  on.addEventListener('change', () => setPower(printer, true));
  off.addEventListener('change', () => setPower(printer, false));
  onSettingsChanged(showSettings);

  for (const event of ['started', 'stopped', 'server-error']) printer.on(event, showPower);
  printer.on('label', (label) => showLabel(labels, label));
  announceEvents(printer);

  find('#printer-tabs').append(tab);
  find('#printer-panes').append(pane);
  showPower();
  if (isOn(printer)) printer.start();
}

function announceEvents(printer) {
  const { configs } = printer;
  const error = { type: 'danger', icon: 'remove-sign' };

  printer.on('started', () => notify(`Printer "${configs.name}" started on ${configs.host}:${configs.port}`));
  printer.on('stopped', () => notify(`Printer "${configs.name}" stopped`));
  printer.on('server-error', ({ message }) => notify(`Server error on "${configs.name}": ${message}`, error));
  printer.on('received', ({ client, bytes }) => {
    notify(`${bytes} bytes received from ${client}`, { type: 'info', icon: 'print' });
  });
  printer.on('rejected', () => notify('An HTTP request that is not a print job was refused', error));
  printer.on('command', ({ command, message }) => {
    notify(message ? `Command ${command} executed: ${message}` : `Replied to ${command}`);
  });
  printer.on('render-error', ({ message }) => notify(`Label not rendered: ${message}`, error));
  printer.on('saved', ({ fileName, folder }) => {
    notify(`Label ${fileName} saved in ${folder}`, { type: 'info', icon: 'floppy-saved' });
  });
  printer.on('save-error', ({ message }) => notify(`Label not saved: ${message}`, error));
  printer.on('status', ({ waiting, heldBy }) => {
    if (heldBy.length === 0) return notify(`"${configs.name}" is printing again`, { type: 'info', icon: 'play' });
    const text = `"${configs.name}" is not printing: ${describeFaults(heldBy)}. Labels waiting: ${waiting}`;
    notify(text, { type: 'warning', icon: 'pause' });
  });
}

// Move the new label in from the top, like paper out of a printer
function showLabel(labels, { image, width, height }) {
  const size = { width: LABEL_WIDTH, height: (LABEL_WIDTH * height) / width };
  const img = create('img', { ...size, className: 'label-zpl border', alt: 'Printed label' });
  img.onload = () => URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(new Blob([image], { type: 'image/png' }));
  labels.prepend(img);
  labels.animate(
    { transform: [`translateY(-${size.height + 20}px)`, 'none'] },
    { duration: 1500, easing: 'ease-in-out' }
  );
}
