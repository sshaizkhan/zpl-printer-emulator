import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useStore } from '../../store';

const buttonOf = (panel) => document.getElementById(`open-${panel}`);

/** Puts the focus into a panel that the user has opened, and back to its button once it is closed. */
export function usePanelFocus(openPanel) {
  useEffect(() => {
    const panel = document.getElementById('panel');
    if (!panel || useStore.getState().loading) return; // the online demo opens one while it starts
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    return () => {
      const isLost = document.activeElement === document.body; // it was in the panel, which is gone
      if (isLost) buttonOf(openPanel)?.focus();
    };
  }, [openPanel]);
}

/** A form beside the labels, so that its effect on the printer can be seen. footer holds its buttons. */
export default function Panel({ title, footer, onSubmit, children }) {
  const togglePanel = useStore((state) => state.togglePanel);
  const close = () => togglePanel(null);

  useEffect(() => {
    const closeOnEscape = ({ key }) => key === 'Escape' && !document.querySelector('dialog[open]') && close();
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  });

  const submit = (event) => {
    event.preventDefault();
    onSubmit?.();
  };

  return (
    <form
      id="panel"
      tabIndex={-1}
      aria-label={title}
      onSubmit={submit}
      className="absolute inset-y-0 right-0 z-20 flex w-full max-w-[400px] animate-appear flex-col border-l border-line bg-surface shadow-2xl outline-none xl:static xl:w-[400px] xl:shadow-none"
    >
      <div className="flex flex-none items-center justify-between py-3 pl-5 pr-3">
        <h2 className="text-base">{title}</h2>
        <button type="button" onClick={close} className="btn btn-icon" title="Close">
          <X size={18} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 pb-5 pt-1">{children}</div>
      {footer && <div className="flex flex-none justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
    </form>
  );
}
