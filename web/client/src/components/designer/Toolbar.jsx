import { Barcode, Download, Eye, Grid3x3, Square, Trash2, Type, Upload, XCircle } from 'lucide-react';
import { createElement } from '@core/designer/template.mjs';
import { Input } from '../ui/fields';

const ELEMENTS = [
  { type: 'text', label: 'Text', icon: Type },
  { type: 'box', label: 'Box', icon: Square },
  { type: 'barcode', label: 'Barcode', icon: Barcode },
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
    <div className="flex flex-wrap items-center gap-0.5 border-b border-line bg-surface px-4 py-2">
      <div className="w-44">
        <Input
          aria-label="Template name"
          value={templateName}
          onChange={(event) => onRename(event.target.value)}
          placeholder="Template name"
        />
      </div>
      <Divider />
      {ELEMENTS.map(({ type, label, icon: Icon }) => (
        <button key={type} onClick={() => onAdd(createElement(type))} className="btn" title={`Add ${label}`}>
          <Icon size={16} /> {label}
        </button>
      ))}
      <Divider />
      <button onClick={onToggleGrid} aria-pressed={showGrid} className="btn">
        <Grid3x3 size={16} /> Grid
      </button>
      <button
        onClick={onRemoveSelected}
        disabled={!hasSelection}
        className="btn hover:text-bad"
        title="Delete the selected element (Del)"
      >
        <Trash2 size={16} />
      </button>
      <button onClick={onClear} disabled={isEmpty} className="btn hover:text-bad">
        <XCircle size={16} /> Clear
      </button>
      <Divider />
      <button onClick={() => onOpenDialog('preview')} disabled={isEmpty} className="btn">
        <Eye size={16} /> Preview
      </button>
      <button onClick={() => onOpenDialog('import')} className="btn ml-auto">
        <Upload size={16} /> Import
      </button>
      <button onClick={() => onOpenDialog('export')} disabled={isEmpty} className="btn">
        <Download size={16} /> Export
      </button>
    </div>
  );
}

function Divider() {
  return <div className="mx-1.5 h-5 w-px bg-line" />;
}
