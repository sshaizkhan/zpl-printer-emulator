import { useEffect, useState } from 'react';
import { describeLabelSize, exportTemplate, generateZpl } from '@core/designer/template.mjs';
import { useActivePrinter, useStore } from '../../store';
import Canvas from './Canvas';
import ExportDialog from './ExportDialog';
import ImportDialog from './ImportDialog';
import PreviewDialog from './PreviewDialog';
import PropertiesForm from './PropertiesForm';
import Toolbar from './Toolbar';

export default function DesignerTab() {
  const printer = useActivePrinter();
  const confirm = useStore((state) => state.confirm);
  const { templateName, elements } = useStore((state) => state.template);
  const setTemplate = useStore((state) => state.setTemplate);
  const [selectedId, setSelectedId] = useState(null);
  const [showGrid, setShowGrid] = useState(false);
  const [openDialog, setOpenDialog] = useState(null); // import, export or preview
  const selected = elements.find(({ id }) => id === selectedId);
  const closeDialog = () => setOpenDialog(null);

  const setElements = (update) => setTemplate(({ elements: current }) => ({ elements: update(current) }));
  const add = (element) => {
    setElements((current) => [...current, element]);
    setSelectedId(element.id);
  };
  const replace = (element) =>
    setElements((current) => current.map((other) => (other.id === element.id ? element : other)));
  const removeSelected = () => {
    setElements((current) => current.filter(({ id }) => id !== selectedId));
    setSelectedId(null);
  };
  const clear = async () => {
    if (!(await confirm('Remove all elements from the label?', 'Clear label'))) return;
    setElements(() => []);
    setSelectedId(null);
  };
  const load = (template) => {
    setTemplate(() => template);
    setSelectedId(null);
    closeDialog();
  };

  useEffect(() => {
    if (!selectedId) return undefined;
    const removeOnDelete = ({ key, target }) => {
      if (key === 'Delete' && !target.matches('input, textarea, select')) removeSelected();
    };
    document.addEventListener('keydown', removeOnDelete);
    return () => document.removeEventListener('keydown', removeOnDelete);
  });

  return (
    <div className="flex h-full flex-col">
      <Toolbar
        templateName={templateName}
        onRename={(name) => setTemplate(() => ({ templateName: name }))}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid(!showGrid)}
        isEmpty={elements.length === 0}
        hasSelection={!!selected}
        onAdd={add}
        onRemoveSelected={removeSelected}
        onClear={clear}
        onOpenDialog={setOpenDialog}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Canvas
          settings={printer}
          elements={elements}
          selectedId={selectedId}
          showGrid={showGrid}
          onSelect={setSelectedId}
          onChange={replace}
        />
        <aside className="max-h-64 flex-none overflow-y-auto border-t border-line bg-surface p-4 md:max-h-none md:w-64 md:border-l md:border-t-0">
          <h2 className="mb-3">Properties</h2>
          {selected ? (
            <PropertiesForm key={selected.id} element={selected} onChange={replace} />
          ) : (
            <p className="text-muted">Select an element to edit its properties.</p>
          )}
        </aside>
      </div>

      <footer className="flex flex-none flex-wrap gap-x-5 border-t border-line bg-surface px-4 py-2 text-xs text-muted">
        <span>{describeLabelSize(printer)}</span>
        <span>
          {elements.length} element{elements.length === 1 ? '' : 's'}
        </span>
        <span>Positions in mm from the top left</span>
      </footer>

      {openDialog === 'import' && <ImportDialog onImport={load} onClose={closeDialog} />}
      {openDialog === 'export' && (
        <ExportDialog template={exportTemplate(templateName, elements)} onClose={closeDialog} />
      )}
      {openDialog === 'preview' && (
        <PreviewDialog zpl={generateZpl(elements, printer)} settings={printer} onClose={closeDialog} />
      )}
    </div>
  );
}
