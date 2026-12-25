import { Clock, Download, Maximize2, Trash2 } from 'lucide-react';

export const downloadName = ({ id }) => `label-${id}.png`;

export default function LabelCard({ label, onOpen, onRemove }) {
  return (
    <div className="group animate-label overflow-hidden rounded-lg border border-gray-200 bg-white transition-shadow hover:shadow-md dark:border-gray-800 dark:bg-gray-900">
      <div className="relative bg-white p-2 dark:bg-gray-800">
        <img
          src={label.image}
          alt="Printed label"
          className="max-h-[200px] w-full border border-gray-100 object-contain dark:border-gray-700"
        />
        <div className="absolute inset-0 flex items-center justify-center gap-2 opacity-0 transition-all focus-within:opacity-100 group-hover:bg-black/30 group-hover:opacity-100">
          <button onClick={onOpen} className="label-action text-gray-700" title="View full size">
            <Maximize2 size={16} />
          </button>
          <a href={label.image} download={downloadName(label)} className="label-action text-gray-700" title="Download">
            <Download size={16} />
          </a>
          <button onClick={onRemove} className="label-action text-red-500" title="Delete">
            <Trash2 size={16} />
          </button>
        </div>
      </div>
      <div className="flex items-center gap-1.5 border-t border-gray-100 px-2 py-1.5 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
        <Clock size={12} />
        {new Date(label.timestamp).toLocaleTimeString()}
      </div>
    </div>
  );
}
