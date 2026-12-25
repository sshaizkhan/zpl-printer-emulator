import { useState } from 'react';
import { AlertTriangle, Image } from 'lucide-react';
import { configurePrinter, removeLabel } from '../../api';
import { attempt, useActivePrinter, useStore } from '../../store';
import LabelCard from './LabelCard';
import LabelViewer from './LabelViewer';

const NO_LABELS = [];
const PRINTING = { waiting: 0, heldBy: [], reason: '' };

const countLabels = (count) => `${count} label${count === 1 ? '' : 's'}`;

export default function PrinterTab() {
  const { id } = useActivePrinter();
  const labels = useStore((state) => state.labels[id] ?? NO_LABELS);
  const [openLabelId, setOpenLabelId] = useState(null);
  const openLabel = labels.find((label) => label.id === openLabelId);

  const remove = (label) => attempt(() => removeLabel(label), 'Label not removed');

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-gray-200 bg-gray-50 px-4 py-2 text-sm text-gray-500 dark:border-gray-700 dark:bg-gray-800/50 dark:text-gray-400">
        <Image size={14} />
        {countLabels(labels.length)} rendered
        {labels.length > 0 && <span className="ml-auto text-xs">Latest first</span>}
      </div>
      <HeldLabels printerId={id} />

      <div className="flex-1 overflow-auto p-4">
        {labels.length === 0 ? (
          <NoLabels />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {labels.map((label) => (
              <LabelCard
                key={label.id}
                label={label}
                onOpen={() => setOpenLabelId(label.id)}
                onRemove={() => remove(label)}
              />
            ))}
          </div>
        )}
      </div>

      {openLabel && (
        <LabelViewer label={openLabel} onRemove={() => remove(openLabel)} onClose={() => setOpenLabelId(null)} />
      )}
    </div>
  );
}

/** Tells which faults hold the labels, if any, and offers to clear them. */
function HeldLabels({ printerId }) {
  const { waiting, heldBy, reason } = useStore((state) => state.printStatuses[printerId] ?? PRINTING);
  if (heldBy.length === 0) return null;

  const clearFaults = () =>
    attempt(
      () => configurePrinter(printerId, Object.fromEntries(heldBy.map((key) => [key, false]))),
      'Faults not cleared'
    );

  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200"
    >
      <AlertTriangle size={16} className="flex-none" />
      Not printing: {reason}. {countLabels(waiting)} waiting.
      <button onClick={clearFaults} className="btn-secondary ml-auto flex-none text-xs">
        Clear and print
      </button>
    </div>
  );
}

function NoLabels() {
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-2xl bg-gray-100 dark:bg-gray-800">
        <Image size={36} className="text-gray-400 dark:text-gray-500" />
      </div>
      <h2 className="mb-1 text-lg font-medium text-gray-700 dark:text-gray-300">No labels yet</h2>
      <p className="max-w-sm text-sm text-gray-500 dark:text-gray-400">
        Start the TCP server and send ZPL data to see rendered labels appear here. You can also use the Test button to
        send ZPL manually.
      </p>
    </div>
  );
}
