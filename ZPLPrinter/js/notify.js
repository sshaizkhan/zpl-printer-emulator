import { create, find } from './dom.js';

const VISIBLE_MS = { danger: 5000 };
const DEFAULT_VISIBLE_MS = 2000;

/** Show a message for a moment. type: success, info, warning or danger. icon: the name of a glyphicon. */
export function notify(text, { type = 'success', icon = 'info-sign' } = {}) {
  console[type === 'danger' ? 'error' : 'info'](text);
  const alert = create(
    'div',
    { className: `alert alert-${type}`, role: 'alert' },
    create('i', { className: `glyphicon glyphicon-${icon}` }),
    create('span', { textContent: text })
  );
  find('#notifications').append(alert);
  setTimeout(async () => {
    await alert.animate({ opacity: 0 }, 1000).finished;
    alert.remove();
  }, VISIBLE_MS[type] ?? DEFAULT_VISIBLE_MS);
}
