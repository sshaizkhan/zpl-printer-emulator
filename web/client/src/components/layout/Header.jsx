import { useState } from 'react';
import {
  AlertTriangle,
  FlaskConical,
  Moon,
  PenTool,
  Power,
  PowerOff,
  Printer,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import * as api from '../../api';
import { attempt, useActivePrinter, useStore } from '../../store';
import ErrorsDialog from '../dialogs/ErrorsDialog';
import SettingsDialog from '../dialogs/SettingsDialog';
import TestDialog from '../dialogs/TestDialog';
import PrinterTabs from './PrinterTabs';

const TABS = [
  { id: 'printer', label: 'Printer', icon: Printer },
  { id: 'designer', label: 'Label Designer', icon: PenTool },
];

const DIALOGS = { test: TestDialog, errors: ErrorsDialog, settings: SettingsDialog };

export default function Header() {
  const activeTab = useStore((state) => state.activeTab);
  const selectTab = useStore((state) => state.selectTab);
  const [openDialog, setOpenDialog] = useState(null);
  const Dialog = DIALOGS[openDialog];

  return (
    <header className="flex-none border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-white">
            <Printer size={20} />
          </div>
          <div>
            <h1 className="text-lg font-bold text-gray-900 dark:text-white">ZPL Printer Emulator</h1>
            <p className="text-xs text-gray-500 dark:text-gray-400">EN Systems &middot; v{__APP_VERSION__}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <PowerSwitch />
          <div className="h-6 w-px bg-gray-200 dark:bg-gray-700" />
          <DarkModeSwitch />
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-gray-100 px-4 py-1.5 dark:border-gray-800">
        <nav className="flex gap-1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => selectTab(id)} className={`nav-tab ${activeTab === id ? 'is-active' : ''}`}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-1">
          <button onClick={() => setOpenDialog('test')} className="btn-ghost text-xs">
            <FlaskConical size={15} />
            Test
          </button>
          <button onClick={() => setOpenDialog('errors')} className="btn-ghost btn-ghost-danger text-xs">
            <AlertTriangle size={15} />
            Errors
          </button>
          <ClearLabelsButton />
          <button onClick={() => setOpenDialog('settings')} className="btn-ghost text-xs">
            <Settings size={15} />
            Settings
          </button>
        </div>
      </div>

      {activeTab === 'printer' && <PrinterTabs />}
      {Dialog && <Dialog onClose={() => setOpenDialog(null)} />}
    </header>
  );
}

function PowerSwitch() {
  const { id, host, port } = useActivePrinter();
  const running = useStore((state) => state.tcpStatuses[id]?.running);

  // The server tells every client when a printer could not be started
  const toggle = () => (running ? api.stopPrinter(id) : api.startPrinter(id)).catch(console.error);

  return (
    <>
      <div className="flex items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-1.5 dark:border-gray-800 dark:bg-black/40">
        <span className={`led ${running ? 'is-live' : ''}`} />
        <span className="font-mono text-xs tabular-nums tracking-tight text-gray-600 dark:text-gray-300">
          {running ? `${host}:${port}` : 'OFFLINE'}
        </span>
      </div>
      <button
        onClick={toggle}
        className={`btn-icon ${running ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-400'}`}
        title={running ? 'Stop TCP server' : 'Start TCP server'}
      >
        {running ? <Power size={20} /> : <PowerOff size={20} />}
      </button>
    </>
  );
}

function DarkModeSwitch() {
  const darkMode = useStore((state) => state.darkMode);
  const toggleDarkMode = useStore((state) => state.toggleDarkMode);
  return (
    <button onClick={toggleDarkMode} className="btn-icon" title="Toggle dark mode">
      {darkMode ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

function ClearLabelsButton() {
  const { id } = useActivePrinter();
  const count = useStore((state) => state.labels[id]?.length ?? 0);

  const clear = () => {
    if (!confirm(`Remove ${count} label${count === 1 ? '' : 's'}?`)) return;
    attempt(() => api.clearLabels(id), 'Labels not removed');
  };

  return (
    <button onClick={clear} disabled={count === 0} className="btn-ghost text-xs">
      <Trash2 size={15} />
      Clear
    </button>
  );
}
