import { useMemo, useState } from 'react';
import { LayoutGrid, Trash2 } from 'lucide-react';
import { clearLabels } from '../../api';
import { hangingLabels } from '../../hanging-labels';
import { attempt, NO_LABELS, useActivePrinter, useStore } from '../../store';
import LabelStage from './LabelStage';

/** The printer with the labels that hang out of it, and all printed labels beside it, or on their own. */
export default function LabelsTab() {
  const { id } = useActivePrinter();
  const labels = useStore((state) => state.labels[id] ?? NO_LABELS);
  const confirm = useStore((state) => state.confirm);
  const torn = useStore((state) => state.torn[id]);
  const [openedId, setOpenedId] = useState(null); // null: the printer is shown
  const [overview, setOverview] = useState(false);
  const hanging = useMemo(() => hangingLabels(labels, torn), [labels, torn]);
  const opened = labels.find((label) => label.id === openedId);
  const current = opened ?? hanging[0];

  const open = (label) => {
    setOpenedId(label === hanging[0] ? null : label.id);
    setOverview(false);
  };
  const clear = async () => {
    if (await confirm(`Delete all ${labels.length} labels of this printer?`, 'Delete labels')) {
      attempt(() => clearLabels(id), 'Labels not removed');
    }
  };

  return (
    <div className="flex h-full flex-col md:flex-row">
      {(!overview || labels.length === 0) && <LabelStage hanging={hanging} opened={opened} onOpen={setOpenedId} />}

      {labels.length > 0 && (
        <section
          aria-label="Printed labels"
          className={`flex min-h-0 flex-col border-line bg-surface ${
            overview ? 'flex-1' : 'flex-none border-t md:w-44 md:border-l md:border-t-0'
          }`}
        >
          <div className="flex flex-none items-center py-2 pl-4 pr-2">
            <h2 className="mr-auto">
              {labels.length} label{labels.length === 1 ? '' : 's'}
            </h2>
            <button
              onClick={() => setOverview(!overview)}
              aria-pressed={overview}
              className="btn btn-icon"
              title="Show all labels"
            >
              <LayoutGrid size={16} />
            </button>
            <button onClick={clear} className="btn btn-icon hover:text-bad" title="Delete all labels">
              <Trash2 size={16} />
            </button>
          </div>
          <div
            className={
              overview
                ? 'grid flex-1 grid-cols-[repeat(auto-fill,minmax(150px,1fr))] content-start gap-4 overflow-y-auto px-4 pb-4 pt-1'
                : 'flex gap-3 overflow-auto px-4 pb-4 pt-1 md:flex-1 md:flex-col'
            }
          >
            {labels.map((label) => (
              <Thumbnail
                key={label.id}
                label={label}
                current={!overview && label === current}
                className={overview ? '' : 'w-20 flex-none md:w-auto'}
                onOpen={() => open(label)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Thumbnail({ label, current, className, onOpen }) {
  return (
    <button
      onClick={onOpen}
      aria-current={current || undefined}
      className={`text-left ${className} ${current ? '' : 'text-muted hover:text-ink'}`}
    >
      <span
        className={`flex items-center justify-center rounded-lg bg-stage p-2 ring-inset ${
          current ? 'ring-2 ring-accent' : 'hover:ring-1 hover:ring-muted/50'
        }`}
      >
        <img src={label.image} alt="Printed label" loading="lazy" className="max-h-44 max-w-full shadow-sm" />
      </span>
      <time className="mt-1 block text-xs tabular-nums">{new Date(label.timestamp).toLocaleTimeString()}</time>
    </button>
  );
}
