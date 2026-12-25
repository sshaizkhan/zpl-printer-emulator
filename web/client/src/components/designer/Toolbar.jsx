import { BarChart3, Download, Eye, Grid3x3, Minus, Trash2, Type, Upload, XCircle } from 'lucide-react';
import { createElement } from '@core/designer/template.mjs';
import { Input } from '../ui/fields';

const ELEMENTS = [
  { type: 'text', label: 'Text', icon: Type },
  { type: 'box', label: 'Box', icon: Minus },
  { type: 'barcode', label: 'Barcode', icon: BarChart3 },
];

export default function Toolbar({
  templateName,
  onRename,
  showGrid,
  onToggleGrid,
  isEmpty,
  hasSelection,
  onAdd,
  onRemoveSelected,
  onClear,
  onOpenDialog,
}) {
  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-gray-200 bg-gray-50 px-4 py-2 dark:border-gray-700 dark:bg-gray-800/50">
      <label className="compact flex items-center gap-1.5 text-xs font-medium text-gray-500 dark:text-gray-400">
        Name:
        <Input
          className="w-40"
          value={templateName}
          onChange={(event) => onRename(event.target.value)}
          placeholder="templateName"
        />
      </label>
      <Divider />
      {ELEMENTS.map(({ type, label, icon: Icon }) => (
        <button
          key={type}
          onClick={() => onAdd(createElement(type))}
          className="btn-ghost text-xs"
          title={`Add ${label}`}
        >
          <Icon size={14} /> {label}
        </button>
      ))}
      <Divider />
      <button onClick={onToggleGrid} aria-pressed={showGrid} className="btn-ghost text-xs">
        <Grid3x3 size={14} /> Grid
      </button>
      <button
        onClick={onRemoveSelected}
        disabled={!hasSelection}
        className="btn-ghost btn-ghost-danger text-xs"
        title="Delete the selected element (Del)"
      >
        <Trash2 size={14} />
      </button>
      <button onClick={onClear} disabled={isEmpty} className="btn-ghost btn-ghost-danger text-xs">
        <XCircle size={14} /> Clear
      </button>
      <Divider />
      <button onClick={() => onOpenDialog('preview')} disabled={isEmpty} className="btn-ghost text-xs">
        <Eye size={14} /> Preview
      </button>
      <button onClick={() => onOpenDialog('import')} className="btn-ghost ml-auto text-xs">
        <Upload size={14} /> Import
      </button>
      <button onClick={() => onOpenDialog('export')} disabled={isEmpty} className="btn-ghost text-xs">
        <Download size={14} /> Export
      </button>
    </div>
  );
}

function Divider() {
  return <div className="mx-1 h-5 w-px bg-gray-300 dark:bg-gray-600" />;
}
