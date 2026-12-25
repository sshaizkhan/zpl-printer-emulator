import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';

const WIDTHS = { sm: 'max-w-md', md: 'max-w-2xl', lg: 'max-w-4xl' };

/** A dialog. footer holds its buttons. With onSubmit, the content is a form that the footer can submit. */
export default function Modal({ title, size = 'md', footer, onSubmit, onClose, children }) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    dialog.querySelector('textarea')?.focus();
    return () => dialog.close(); // returns the focus to where it was
  }, []);

  const submit = (event) => {
    event.preventDefault();
    onSubmit();
  };
  // The browser closes the dialog on Escape. In development, React also closes and reopens it once.
  const handleClose = () => ref.current?.open === false && onClose();
  const Content = onSubmit ? 'form' : 'div';

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={handleClose}
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
      className={`w-[calc(100%-2rem)] ${WIDTHS[size]} animate-appear rounded-2xl bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/50`}
    >
      <Content onSubmit={onSubmit && submit} className="flex max-h-[85vh] flex-col">
        <div className="flex flex-none items-center justify-between py-3 pl-6 pr-3">
          <h2 className="text-base">{title}</h2>
          <button type="button" onClick={onClose} className="btn btn-icon" title="Close">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto px-6 pb-5 pt-1">{children}</div>
        <div className="flex flex-none justify-end gap-2 border-t border-line px-6 py-3">{footer}</div>
      </Content>
    </dialog>
  );
}
