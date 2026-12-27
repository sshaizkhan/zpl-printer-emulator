import { useEffect, useRef, useState } from 'react';

/** A button that opens a list of actions: [{ label, icon, onClick }]. children are what the button shows. */
export default function Menu({ items, title, className = '', children }) {
  const [isOpen, setOpen] = useState(false);
  const root = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    root.current.querySelector('[role=menuitem]')?.focus();
    const close = (event) => !root.current.contains(event.target) && setOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [isOpen]);

  const close = () => {
    setOpen(false);
    root.current.querySelector('button').focus();
  };
  const handleKey = (event) => {
    if (!isOpen) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === 'Tab') setOpen(false);
    if (event.key !== 'Escape' && !step) return;
    event.preventDefault();
    event.stopPropagation(); // the page has shortcuts too
    if (!step) {
      close();
      return;
    }
    const entries = [...root.current.querySelectorAll('[role=menuitem]')];
    const next = entries.indexOf(document.activeElement) + step;
    entries[(next + entries.length) % entries.length].focus();
  };

  return (
    <div ref={root} className="relative" onKeyDown={handleKey}>
      <button
        type="button"
        title={title}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className={`btn ${className}`}
      >
        {children}
      </button>
      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 top-full z-40 mt-1 w-max min-w-44 rounded-lg border border-line bg-surface p-1 shadow-xl"
        >
          {items.map(({ label, icon: Icon, onClick }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                onClick();
              }}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-sunken focus:bg-sunken focus:outline-none"
            >
              <Icon size={15} className="text-muted" />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
