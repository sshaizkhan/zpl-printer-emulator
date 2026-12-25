import { createCheckbox, find } from './dom.js';
import { notify } from './notify.js';
import { activePrinter, configure } from './printers.js';

const fs = require('fs');
const { ipcRenderer } = require('electron');
const { Modal } = require('bootstrap');
const { errorStatus, isTruthy, unescapeZpl } = require('../core');
const flags = require('../core/flags.json');

const HELLO_WORLD = '^XA^CFA,50^FO100,100^FDHello World^FS^XZ';

const settingsForm = find('#settings-dialog form');
const errorsForm = find('#errors-dialog form');
const testForm = find('#test-dialog form');

const modalOf = (element) => Modal.getOrCreateInstance(element.closest('.modal'));

/** Ask for confirmation. Resolves to true or false. */
export function confirmAction(question, actionLabel) {
  const dialog = find('#confirm-dialog');
  const action = find('.btn-primary', dialog);
  find('.modal-body', dialog).textContent = question;
  action.textContent = actionLabel;
  modalOf(dialog).show();
  return new Promise((resolve) => {
    action.onclick = () => {
      resolve(true); // before the dialog is hidden, which would answer false
      modalOf(dialog).hide();
    };
    dialog.addEventListener('hidden.bs.modal', () => resolve(false), { once: true });
  });
}

// The names of the fields are those of the settings
const fieldsOf = (form) => [...form.elements].filter((field) => field.name);
const readField = (field) => (field.type === 'checkbox' ? field.checked : field.value);
const readForm = (form) => Object.fromEntries(fieldsOf(form).map((field) => [field.name, readField(field)]));

function openSettingsForm(form) {
  const { configs } = activePrinter();
  for (const field of fieldsOf(form)) {
    if (field.type === 'checkbox') field.checked = isTruthy(configs[field.name]);
    else field.value = configs[field.name] ?? '';
    field.savedValue = readField(field);
  }
  form.dispatchEvent(new Event('change'));
  modalOf(form).show();
}

// Save only what was edited, because the printer can change its settings too, e.g. with ~PP
function saveSettingsForm(form) {
  const edited = fieldsOf(form).filter((field) => readField(field) !== field.savedValue);
  configure(activePrinter(), Object.fromEntries(edited.map((field) => [field.name, readField(field)])));
  modalOf(form).hide();
  notify('Settings saved', { type: 'info', icon: 'settings' });
}

export const openSettingsDialog = () => openSettingsForm(settingsForm);
export const openErrorsDialog = () => openSettingsForm(errorsForm);

export function openTestDialog() {
  testForm.reset();
  modalOf(testForm).show();
}

function print(data) {
  modalOf(testForm).hide();
  notify('Printing test data', { type: 'info', icon: 'printer' });
  activePrinter().receive(data);
}

export function initDialogs() {
  for (const group of document.querySelectorAll('[data-flags]')) {
    group.append(...flags[group.dataset.flags].map(({ key, label }) => createCheckbox(label, { name: key }).root));
  }

  for (const form of [settingsForm, errorsForm]) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      saveSettingsForm(form);
    });
  }

  const { saveLabels, filetype, path } = settingsForm.elements;
  const choosePath = find('#btn-choose-path');
  settingsForm.addEventListener('change', () => {
    for (const field of [filetype, path, choosePath]) field.disabled = !saveLabels.checked;
  });
  choosePath.addEventListener('click', async () => {
    path.value = (await ipcRenderer.invoke('choose-folder')) ?? path.value;
  });

  errorsForm.addEventListener('change', () => {
    const settings = { ...activePrinter().configs, ...readForm(errorsForm) };
    find('#hqes-preview').textContent = errorStatus(settings).join('\n');
  });

  testForm.addEventListener('submit', (event) => {
    event.preventDefault();
    print(unescapeZpl(testForm.elements.zpl.value));
  });
  find('#btn-hello-world').addEventListener('click', () => print(HELLO_WORLD));
  find('#btn-raw-file').addEventListener('click', async () => {
    const file = await ipcRenderer.invoke('choose-file');
    if (file) print(fs.readFileSync(file));
  });
}
