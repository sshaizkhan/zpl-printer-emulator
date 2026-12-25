import { Plus, X } from 'lucide-react';
import * as api from '../../api';
import { attempt, useStore } from '../../store';

export default function PrinterTabs() {
  const printers = useStore((state) => state.printers);
  const selectPrinter = useStore((state) => state.selectPrinter);

  const add = () => attempt(async () => selectPrinter((await api.addPrinter()).id), 'Printer not added');

  return (
    <div className="flex items-center gap-1 overflow-x-auto border-t border-gray-100 px-4 py-1 dark:border-gray-800">
      {printers.map((printer) => (
        <PrinterTab key={printer.id} printer={printer} removable={printers.length > 1} />
      ))}
      <button
        onClick={add}
        className="ml-1 rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-emerald-600 dark:hover:bg-gray-800"
        title="Add printer"
      >
        <Plus size={14} />
      </button>
    </div>
  );
}

function PrinterTab({ printer: { id, name, port }, removable }) {
  const active = useStore((state) => state.activePrinterId === id);
  const selectPrinter = useStore((state) => state.selectPrinter);

  const remove = () => {
    if (!confirm(`Remove printer "${name}"? This will stop its server and clear its labels.`)) return;
    attempt(() => api.removePrinter(id), 'Printer not removed');
  };

  return (
    <div
      className={`flex flex-none items-center rounded-t-lg text-xs font-medium transition-all ${
        active
          ? 'border border-b-0 border-gray-200 bg-white text-brand-700 dark:border-gray-700 dark:bg-gray-900 dark:text-brand-400'
          : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800'
      }`}
    >
      <button onClick={() => selectPrinter(id)} className="flex items-center gap-1.5 px-3 py-1.5">
        <StatusDot printerId={id} />
        {name}
        <span className="text-[10px] text-gray-400">:{port}</span>
      </button>
      {removable && (
        <button
          onClick={remove}
          className="mr-2 rounded p-0.5 text-gray-400 hover:bg-red-100 hover:text-red-500 dark:hover:bg-red-900/30"
          title={`Remove ${name}`}
        >
          <X size={10} />
        </button>
      )}
    </div>
  );
}

function StatusDot({ printerId }) {
  const running = useStore((state) => state.tcpStatuses[printerId]?.running);
  const reason = useStore((state) => state.printStatuses[printerId]?.reason);
  let color = 'bg-gray-300 dark:bg-gray-600';
  if (running) color = reason ? 'bg-amber-500' : 'bg-emerald-500';
  return <span title={reason && `Not printing: ${reason}`} className={`h-2 w-2 rounded-full ${color}`} />;
}
