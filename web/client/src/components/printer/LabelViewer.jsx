import { Download, Trash2 } from 'lucide-react';
import { downloadName } from './LabelCard';

export default function LabelViewer({ label, onRemove, onClose }) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-8 backdrop-blur-sm"
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="max-h-full max-w-full overflow-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900">
        <div className="mb-3 flex items-center gap-2">
          <span className="mr-auto text-sm text-gray-500 dark:text-gray-400">
            {new Date(label.timestamp).toLocaleString()}
          </span>
          <a href={label.image} download={downloadName(label)} className="btn-secondary text-xs">
            <Download size={14} />
            Download PNG
          </a>
          <button onClick={onRemove} className="btn-danger text-xs">
            <Trash2 size={14} />
            Delete
          </button>
          <button onClick={onClose} className="btn-ghost text-xs">
            Close
          </button>
        </div>
        <img
          src={label.image}
          alt="Printed label"
          className="max-h-[80vh] max-w-[80vw] border border-gray-200 dark:border-gray-700"
        />
      </div>
    </div>
  );
}
