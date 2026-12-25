import { canvasLayout, dragElement, drawElement, GRID_MM, RESIZE_HANDLES } from '../../core/designer/canvas.mjs';
import { PROPERTIES, readProperty, writeProperty } from '../../core/designer/properties.mjs';
import { create, createCheckbox } from './dom.js';

const MAX_SIZE = { maxWidth: 500, maxHeight: 700 }; // pixels

/**
 * The canvas and the properties form of the label designer.
 * onChange is called when elements are added, removed or changed.
 */
export class LabelDesigner {
  constructor(canvas, propertiesForm, { onChange }) {
    this.canvas = canvas;
    this.propertiesForm = propertiesForm;
    this.onChange = onChange;
    this.elements = [];
    this.selectedId = null;
    this.showGrid = false;
    this.fields = []; // { field, input } of the properties form

    canvas.addEventListener('mousedown', () => this.select(null));
    document.addEventListener('keydown', ({ key, target }) => {
      if (key === 'Delete' && !target.matches('input, textarea, select')) this.removeSelected();
    });
  }

  get selected() {
    return this.elements.find(({ id }) => id === this.selectedId);
  }

  /** Use the label size of these printer settings. */
  setLabel(settings) {
    this.layout = canvasLayout(settings, MAX_SIZE);
    Object.assign(this.canvas.style, this.layout.style);
    this.canvas.style.setProperty('--grid', `${GRID_MM * this.layout.scale}px`);
    this.draw();
  }

  setElements(elements) {
    this.elements = elements;
    this.select(null);
    this.onChange();
  }

  add(element) {
    this.elements.push(element);
    this.select(element.id);
    this.onChange();
  }

  removeSelected() {
    if (this.selected) this.setElements(this.elements.filter(({ id }) => id !== this.selectedId));
  }

  select(id) {
    this.selectedId = id;
    this.draw();
    this.buildProperties();
  }

  /** Replace the selected element by a changed version of it. */
  change(element) {
    this.elements = this.elements.map((other) => (other.id === element.id ? element : other));
    this.draw();
    this.updateProperties();
    this.onChange();
  }

  toggleGrid() {
    this.showGrid = !this.showGrid;
    this.canvas.classList.toggle('has-grid', this.showGrid);
  }

  draw() {
    this.canvas.replaceChildren(...this.elements.map((element) => this.drawElement(element)));
  }

  drawElement(element) {
    const { className, style, text } = drawElement(element, this.layout.scale);
    const node = create('div', { className, textContent: text });
    Object.assign(node.style, style);
    node.addEventListener('mousedown', (event) => this.startDrag(event, element));
    if (element.id !== this.selectedId) return node;

    node.classList.add('selected');
    if (element.type === 'box') {
      for (const handle of RESIZE_HANDLES) {
        const corner = create('div', { className: `resize-handle resize-${handle}` });
        corner.addEventListener('mousedown', (event) => this.startDrag(event, element, handle));
        node.append(corner);
      }
    }
    return node;
  }

  // handle: the resize handle that is dragged, or null to move the element
  startDrag(event, element, handle = null) {
    event.preventDefault();
    event.stopPropagation();
    document.activeElement.blur(); // preventDefault() keeps the focus in the properties form
    if (element.id !== this.selectedId) this.select(element.id);

    const { label, scale } = this.layout;
    const move = ({ clientX, clientY }) => {
      const dx = (clientX - event.clientX) / scale;
      const dy = (clientY - event.clientY) / scale;
      this.change(dragElement(element, handle, { dx, dy, label, snapToGrid: this.showGrid }));
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', () => document.removeEventListener('mousemove', move), { once: true });
  }

  buildProperties() {
    if (!this.selected) {
      this.fields = [];
      const hint = 'Select an element to edit its properties';
      this.propertiesForm.replaceChildren(create('p', { className: 'text-muted small', textContent: hint }));
      return;
    }
    const controls = PROPERTIES[this.selected.type].map((field) => ({ field, ...createControl(field) }));
    this.fields = controls;
    for (const { field, input } of controls) {
      input.addEventListener('input', () => {
        const value = field.kind === 'checkbox' ? input.checked : input.value;
        this.change(writeProperty(this.selected, field, value));
      });
      input.addEventListener('blur', () => this.updateProperties());
    }
    this.propertiesForm.replaceChildren(...controls.map(({ root }) => root));
    this.updateProperties();
  }

  // Leaves the field alone that the user is typing in, see DraftInput in the web client
  updateProperties() {
    if (!this.selected) return;
    for (const { field, input } of this.fields) {
      const value = readProperty(this.selected, field);
      if (field.kind === 'checkbox') input.checked = value;
      else if (input !== document.activeElement) input.value = value;
    }
  }
}

// The HTML of a field in the properties form, as { root, input }
function createControl({ label, kind, options, step = 0.125, wide }) {
  const width = wide ? 'col-12' : 'col-6';
  if (kind === 'checkbox') {
    const { root, input } = createCheckbox(label);
    return { root: create('div', { className: width }, root), input };
  }
  const input =
    kind === 'select'
      ? create('select', { className: 'form-select form-select-sm' }, ...options.map((option) => new Option(option)))
      : create('input', {
          className: 'form-control form-control-sm',
          type: kind === 'number' ? 'number' : 'text',
          step,
        });
  return { root: create('label', { className: `${width} form-label` }, label, input), input };
}
