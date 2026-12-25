import { useEffect, useState } from 'react';
import { describeLabelSize, exportTemplate, generateZpl } from '@core/designer/template.mjs';
import { useActivePrinter } from '../../store';
import Canvas from './Canvas';
import ExportDialog from './ExportDialog';
import ImportDialog from './ImportDialog';
import PreviewDialog from './PreviewDialog';
import PropertiesForm from './PropertiesForm';
import Toolbar from './Toolbar';

export default function DesignerTab() {
  const printer = useActivePrinter();
  const [templateName, setTemplateName] = useState('');
  const [elements, setElements] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [showGrid, setShowGrid] = useState(false);
  const [openDialog, setOpenDialog] = useState(null); // import, export or preview
  const selected = elements.find(({ id }) => id === selectedId);
  const closeDialog = () => setOpenDialog(null);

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
  const clear = () => {
    if (!confirm('Remove all elements from the canvas?')) return;
    setElements([]);
    setSelectedId(null);
  };
  const load = (template) => {
    setTemplateName(template.templateName);
    setElements(template.elements);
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
        onRename={setTemplateName}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid(!showGrid)}
        isEmpty={elements.length === 0}
        hasSelection={!!selected}
        onAdd={add}
        onRemoveSelected={removeSelected}
        onClear={clear}
        onOpenDialog={setOpenDialog}
      />

      <div className="flex flex-1 overflow-hidden">
        <Canvas
          settings={printer}
          elements={elements}
          selectedId={selectedId}
          showGrid={showGrid}
          onSelect={setSelectedId}
          onChange={replace}
        />
        <aside className="w-64 flex-none overflow-y-auto border-l border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
          <h2 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Properties</h2>
          {selected ? (
            <PropertiesForm key={selected.id} element={selected} onChange={replace} />
          ) : (
            <p className="text-xs text-gray-400 dark:text-gray-500">Select an element to edit its properties</p>
          )}
        </aside>
      </div>

      <footer className="flex items-center gap-4 border-t border-gray-200 bg-gray-50 px-4 py-1.5 text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-800/50 dark:text-gray-400">
        <span>
          Label: <b>{describeLabelSize(printer)}</b>
        </span>
        <span>
          Elements: <b>{elements.length}</b>
        </span>
        <span>Coordinates in mm (origin: top-left)</span>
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
