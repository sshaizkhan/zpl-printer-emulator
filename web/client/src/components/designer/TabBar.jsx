import { X } from 'lucide-react';
import { isChanged, tabsOf, useDesign } from '../../design';
import { useStore } from '../../store';

/** The designs that are open. A dot marks those with changes that are in no file. */
export default function TabBar() {
  const design = useDesign();
  const confirm = useStore((state) => state.confirm);
  const tabs = tabsOf(design);
  if (tabs.length < 2) return null;

  const close = async (tab) => {
    const name = tab.name || 'Untitled label';
    if (isChanged(tab) && !(await confirm(`The changes of ${name} are not saved in a file.`, 'Close without saving'))) {
      return;
    }
    design.closeTab(tab.id);
  };

  return (
    <div
      role="tablist"
      aria-label="Open labels"
      className="flex flex-none overflow-x-auto border-b border-line bg-stage"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === design.id;
        const name = tab.name || 'Untitled label';
        return (
          <div
            key={tab.id}
            onAuxClick={(event) => event.button === 1 && close(tab)}
            className={`flex h-9 max-w-52 flex-none items-center border-r border-line pr-1.5 ${
              isActive ? 'bg-surface font-medium' : 'text-muted hover:text-ink'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => design.selectTab(tab.id)}
              className="flex h-full min-w-0 items-center gap-2 pl-3 pr-1.5 text-[13px]"
            >
              <span className="truncate">{name}</span>
              {isChanged(tab) && (
                <span title="Not saved in a file" className="h-1.5 w-1.5 flex-none rounded-full bg-accent" />
              )}
            </button>
            <button
              type="button"
              aria-label={`Close ${name}`}
              title="Close"
              onClick={() => close(tab)}
              className="flex h-5 w-5 flex-none items-center justify-center rounded text-muted hover:bg-sunken hover:text-ink"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
