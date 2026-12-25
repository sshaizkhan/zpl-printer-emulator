import {
  createElement,
  describeLabelSize,
  exportTemplate,
  generateZpl,
  importTemplate,
} from '../../core/designer/template.mjs';
import { confirmAction, openSettingsDialog } from './dialogs.js';
import { create, find } from './dom.js';
import { LabelDesigner } from './label-designer.js';
import { notify } from './notify.js';
import { activePrinter, onSettingsChanged, render } from './printers.js';

const { Modal } = require('bootstrap');

export function initDesignerTab() {
  const templateName = find('#template-name');
  const designer = new LabelDesigner(find('#designer-canvas'), find('#designer-properties'), {
    onChange: () => (find('#designer-element-count').textContent = designer.elements.length),
  });
  const onClick = (selector, action) => find(selector).addEventListener('click', action);

  onSettingsChanged(() => {
    const { configs } = activePrinter();
    designer.setLabel(configs);
    find('#designer-label-size').textContent = describeLabelSize(configs);
  });

  for (const type of ['text', 'box', 'barcode']) {
    onClick(`#btn-add-${type}`, () => designer.add(createElement(type)));
  }
  onClick('#btn-grid', ({ currentTarget }) => {
    designer.toggleGrid();
    currentTarget.classList.toggle('active', designer.showGrid);
  });
  onClick('#btn-delete-element', () => designer.removeSelected());
  onClick('#btn-clear-elements', async () => {
    if (designer.elements.length === 0) return;
    if (await confirmAction('Remove all elements from the canvas?', 'Remove Elements')) designer.setElements([]);
  });
  onClick('#btn-designer-settings', openSettingsDialog);

  const importDialog = find('#import-dialog');
  const importText = find('textarea', importDialog);
  onClick('#btn-import', () => {
    importText.value = '';
    Modal.getOrCreateInstance(importDialog).show();
  });
  find('form', importDialog).addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const template = importTemplate(importText.value);
      templateName.value = template.templateName;
      designer.setElements(template.elements);
      Modal.getInstance(importDialog).hide();
      notify(`Template imported with ${template.elements.length} elements`);
    } catch ({ message }) {
      notify(`Template not imported: ${message}`, { type: 'danger', icon: 'remove-sign' });
    }
  });

  const exportDialog = find('#export-dialog');
  onClick('#btn-export', () => {
    const template = exportTemplate(templateName.value, designer.elements);
    find('textarea', exportDialog).value = JSON.stringify(template, null, 2);
    Modal.getOrCreateInstance(exportDialog).show();
  });

  const previewDialog = find('#preview-dialog');
  onClick('#btn-preview', () => {
    if (designer.elements.length === 0) {
      notify('Add elements to the template first', { type: 'warning', icon: 'warning-sign' });
      return;
    }
    const { configs } = activePrinter();
    const zpl = generateZpl(designer.elements, configs);
    find('textarea', previewDialog).value = zpl;
    Modal.getOrCreateInstance(previewDialog).show();
    showPreview(find('#preview-image'), zpl, configs);
  });

  for (const dialog of [exportDialog, previewDialog]) {
    find('.btn-copy', dialog).addEventListener('click', async () => {
      await navigator.clipboard.writeText(find('textarea', dialog).value);
      notify('Copied', { type: 'info', icon: 'copy' });
    });
  }
}

async function showPreview(container, zpl, settings) {
  const message = (textContent, className) => container.replaceChildren(create('p', { className, textContent }));
  message('Generating preview...', 'text-muted');
  try {
    const image = new Blob([await render(zpl, settings)], { type: 'image/png' });
    const img = create('img', { className: 'mw-100 border', alt: 'Rendered label' });
    img.onload = () => URL.revokeObjectURL(img.src);
    img.src = URL.createObjectURL(image);
    container.replaceChildren(img);
  } catch (err) {
    message(`Preview failed: ${err.message}`, 'text-danger');
  }
}
