import { Activity, AlertTriangle, BookOpen, PenTool, SendHorizontal, Settings, Tag } from 'lucide-react';
import * as api from '../../api';
import { countFaults } from '../../flags';
import { IS_DEMO } from '../../is-demo';
import { useActivePrinter, useRunning, useStore } from '../../store';

const TABS = [
  { id: 'labels', label: 'Labels', icon: Tag },
  { id: 'designer', label: 'Designer', icon: PenTool },
  { id: 'examples', label: 'Examples', icon: BookOpen },
];

export default function TopBar() {
  const printer = useActivePrinter();
  const faults = countFaults(printer);
  const activeTab = useStore((state) => state.activeTab);
  const selectTab = useStore((state) => state.selectTab);

  return (
    <header className="flex flex-none flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-surface px-4 py-2.5">
      {IS_DEMO ? <h2 className="max-w-56 truncate">{printer.name}</h2> : <PowerSwitch />}

      <nav aria-label="Views" className="order-last flex w-full rounded-lg bg-sunken p-0.5 sm:order-none sm:w-auto">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => selectTab(id)}
            aria-current={activeTab === id ? 'page' : undefined}
            className={`flex h-8 flex-1 items-center justify-center gap-2 rounded-md px-3 font-medium ${
              activeTab === id ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
            }`}
          >
            <Icon size={15} className={activeTab === id ? 'text-accent' : ''} />
            {label}
          </button>
        ))}
      </nav>

      <div className="ml-auto flex items-center gap-1">
        <PanelButton panel="settings" icon={Settings} label="Settings" />
        <PanelButton panel="faults" icon={AlertTriangle} label="Faults">
          {faults > 0 && (
            <span className="rounded-full bg-warn/20 px-1.5 text-xs tabular-nums text-warn">{faults}</span>
          )}
        </PanelButton>
        <PanelButton panel="diagnostics" icon={Activity} label="Diagnostics" />
        <PanelButton panel="send" icon={SendHorizontal} label="Send ZPL" className="btn-tinted ml-1" />
      </div>
    </header>
  );
}

function PanelButton({ panel, icon: Icon, label, className = '', children }) {
  const open = useStore((state) => state.openPanel === panel);
  const togglePanel = useStore((state) => state.togglePanel);
  return (
    <button id={`open-${panel}`} onClick={() => togglePanel(panel)} aria-expanded={open} className={`btn ${className}`}>
      <Icon size={16} />
      <span className="sr-only sm:not-sr-only">{label}</span>
      {children}
    </button>
  );
}

function PowerSwitch() {
  const { id, name, host, port } = useActivePrinter();
  const connected = useStore((state) => state.connected);
  const running = useRunning(id);

  // The server tells every client when a printer could not be started
  const toggle = () => (running ? api.stopPrinter(id) : api.startPrinter(id)).catch(console.error);

  return (
    <div className="flex min-w-0 items-center gap-3">
      <button
        role="switch"
        aria-checked={running}
        aria-label="Accept connections"
        title={running ? 'Turn off' : 'Turn on'}
        disabled={!connected}
        onClick={toggle}
        className={`h-6 w-10 flex-none rounded-full p-0.5 transition-colors ${running ? 'bg-ok' : 'bg-muted/50'}`}
      >
        <span
          className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${running ? 'translate-x-4' : ''}`}
        />
      </button>
      <div className="min-w-0 leading-tight">
        <h2 className="max-w-56 truncate">{name}</h2>
        <p className="font-mono text-xs text-muted">
          {!connected ? 'No connection' : running ? `${host}:${port}` : 'Off'}
        </p>
      </div>
    </div>
  );
}
