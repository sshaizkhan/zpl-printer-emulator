import { LogOut, Moon, Plus, Sun, X } from 'lucide-react';
import * as api from '../../api';
import { IS_DEMO } from '../../is-demo';
import { attempt, useRunning, useStore } from '../../store';

const REPOSITORY = 'https://github.com/sshaizkhan/zpl-printer-emulator';

export default function Sidebar() {
  const printers = useStore((state) => state.printers);
  const selectPrinter = useStore((state) => state.selectPrinter);
  const darkMode = useStore((state) => state.darkMode);
  const toggleDarkMode = useStore((state) => state.toggleDarkMode);
  const hasPassword = useStore((state) => state.login.required);

  const add = () => attempt(async () => selectPrinter((await api.addPrinter()).id), 'Printer not added');
  // Loading the page again forgets the labels
  const logOut = () => attempt(() => api.logOut().then(() => location.reload()), 'Not logged out');

  return (
    <aside className="flex flex-none items-center gap-2 border-b border-line bg-surface px-3 py-2 lg:w-60 lg:flex-col lg:items-stretch lg:border-b-0 lg:border-r lg:p-3">
      <h1 className="flex flex-none items-center gap-2.5 text-[15px] font-semibold tracking-tight lg:px-2 lg:pb-3 lg:pt-1">
        <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="h-8 w-8" />
        <span className="hidden sm:inline">ZPL Printer Emulator</span>
      </h1>

      <nav
        aria-label="Printers"
        className="flex min-w-0 flex-1 gap-1 overflow-x-auto lg:min-h-0 lg:flex-col lg:overflow-y-auto"
      >
        {printers.map((printer) => (
          <PrinterItem key={printer.id} printer={printer} removable={printers.length > 1} />
        ))}
        <button onClick={add} className="btn justify-start gap-2 px-2" title="Add printer">
          <Plus size={16} />
          <span className="hidden lg:inline">Add printer</span>
        </button>
      </nav>

      <div className="flex flex-none items-center justify-between text-xs text-muted lg:pl-2">
        <a
          href={REPOSITORY}
          target="_blank"
          className="hidden hover:text-ink lg:inline"
          title="Open the project on GitHub"
        >
          v{__APP_VERSION__}
        </a>
        <div className="flex">
          <button onClick={toggleDarkMode} className="btn btn-icon" title="Toggle dark mode">
            {darkMode ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          {hasPassword && (
            <button onClick={logOut} className="btn btn-icon" title="Log out">
              <LogOut size={17} />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}

function PrinterItem({ printer: { id, name, port }, removable }) {
  const active = useStore((state) => state.activePrinterId === id);
  const selectPrinter = useStore((state) => state.selectPrinter);
  const confirm = useStore((state) => state.confirm);

  const remove = async () => {
    if (await confirm(`"${name}" stops, and its labels are deleted.`, 'Remove printer')) {
      attempt(() => api.removePrinter(id), 'Printer not removed');
    }
  };

  return (
    <div className={`group flex flex-none items-center rounded-lg ${active ? 'bg-accent/10' : 'hover:bg-sunken/60'}`}>
      <button
        onClick={() => selectPrinter(id)}
        aria-current={active || undefined}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-3 py-2 text-left"
      >
        <StatusLight printerId={id} />
        <span className={`max-w-32 truncate ${active ? 'font-medium' : 'text-muted'}`}>{name}</span>
        {!IS_DEMO && <span className="font-mono text-xs text-muted lg:ml-auto">{port}</span>}
      </button>
      {removable && (
        <button
          onClick={remove}
          className="mr-1.5 flex-none rounded p-1 text-muted hover:text-bad focus-visible:opacity-100 lg:opacity-0 lg:group-hover:opacity-100"
          title={`Remove ${name}`}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

function StatusLight({ printerId }) {
  const connected = useStore((state) => state.connected);
  const running = useRunning(printerId);
  const reason = useStore((state) => state.printStatuses[printerId]?.reason);
  if (!connected) return <span className="led" title="No connection" />;
  if (reason) return <span className="led led-held" title={`Not printing: ${reason}`} />;
  return <span className={`led ${running ? 'led-on' : ''}`} title={running ? 'On' : 'Off'} />;
}
