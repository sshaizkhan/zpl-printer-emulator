export const find = (selector, root = document) => root.querySelector(selector);

/** A copy of the content of a <template>, which must have one root element. */
export const fromTemplate = (id) => document.getElementById(id).content.firstElementChild.cloneNode(true);

/** Create an element with the given properties and children. */
export function create(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

/** An icon from icons.svg. */
export function createIcon(id) {
  const [icon, use] = ['svg', 'use'].map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag));
  icon.setAttribute('class', 'icon');
  use.setAttribute('href', `icons.svg#${id}`);
  icon.append(use);
  return icon;
}

let lastId = 0;

/** A checkbox with its label, as { root, input }. */
export function createCheckbox(label, properties) {
  const input = create('input', {
    type: 'checkbox',
    className: 'form-check-input',
    id: `checkbox-${++lastId}`,
    ...properties,
  });
  const text = create('label', { className: 'form-check-label', htmlFor: input.id, textContent: label });
  return { root: create('div', { className: 'form-check' }, input, text), input };
}
