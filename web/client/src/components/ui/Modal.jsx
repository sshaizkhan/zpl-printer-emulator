import { useEffect } from 'react';
import { X } from 'lucide-react';

const WIDTHS = { md: 'max-w-2xl', lg: 'max-w-4xl' };

/** A dialog. footer holds its buttons. With onSubmit, the content is a form that the footer can submit. */
export default function Modal({ title, icon: Icon, size = 'md', footer, onSubmit, onClose, children }) {
  useEffect(() => {
    const closeOnEscape = (event) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  const submit = (event) => {
    event.preventDefault();
    onSubmit();
  };
  const Content = onSubmit ? 'form' : 'div';

  return (
    <div
      onClick={(event) => event.target === event.currentTarget && onClose()}
      className="fixed inset-0 z-40 flex animate-fade-in items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
    >
      <div
        role="dialog"
        aria-label={title}
        className={`w-full ${WIDTHS[size]} animate-slide-in rounded-2xl bg-white shadow-2xl dark:bg-gray-900`}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4 dark:border-gray-700">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-100 dark:bg-brand-900/30">
              <Icon size={18} className="text-brand-600 dark:text-brand-400" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
          </div>
          <button type="button" onClick={onClose} className="btn-icon" title="Close">
            <X size={20} />
          </button>
        </div>
        <Content onSubmit={onSubmit && submit}>
          <div className="max-h-[70vh] overflow-y-auto px-6 py-4">{children}</div>
          <div className="flex justify-end gap-3 border-t border-gray-200 px-6 py-4 dark:border-gray-700">{footer}</div>
        </Content>
      </div>
    </div>
  );
}
