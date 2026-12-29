import { useEffect } from 'react';
import DesignerTab from './components/designer/DesignerTab';
import ExamplesTab from './components/examples/ExamplesTab';
import LoginPage from './components/layout/LoginPage';
import Sidebar from './components/layout/Sidebar';
import TopBar from './components/layout/TopBar';
import DiagnosticsPanel from './components/panels/DiagnosticsPanel';
import FaultsPanel from './components/panels/FaultsPanel';
import SendPanel from './components/panels/SendPanel';
import SettingsPanel from './components/panels/SettingsPanel';
import LabelsTab from './components/printer/LabelsTab';
import ConnectionState from './components/layout/ConnectionState';
import DemoBanner from './components/layout/DemoBanner';
import { usePanelFocus } from './components/ui/Panel';
import ConfirmDialog from './components/ui/ConfirmDialog';
import Notifications from './components/ui/Notifications';
import { IS_DEMO } from './is-demo';
import { useLinkedDesign } from './useLinkedDesign';
import { useServerState } from './socket';
import { useActivePrinter, useStore } from './store';

const TABS = { labels: LabelsTab, designer: DesignerTab, examples: ExamplesTab };
const PANELS = { send: SendPanel, faults: FaultsPanel, settings: SettingsPanel, diagnostics: DiagnosticsPanel };

export default function App() {
  useServerState();
  useLinkedDesign();
  const Tab = TABS[useStore((state) => state.activeTab)];
  const darkMode = useStore((state) => state.darkMode);
  const openPanel = useStore((state) => state.openPanel);
  const Panel = PANELS[openPanel];
  usePanelFocus(openPanel);
  const printer = useActivePrinter();
  const loggedIn = useStore((state) => state.login.loggedIn);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  if (!loggedIn) return <LoginPage />;
  if (!printer)
    return <p className="p-6 text-muted">{IS_DEMO ? 'Starting the printer...' : 'Connecting to the server...'}</p>;
  return (
    <div className="flex h-full flex-col lg:flex-row">
      <Sidebar />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {IS_DEMO && <DemoBanner />}
        <ConnectionState />
        <TopBar />
        <div className="relative flex min-h-0 flex-1">
          <main className="min-w-0 flex-1">
            <Tab key={Tab === DesignerTab ? 'designer' : printer.id} />
          </main>
          {Panel && <Panel key={printer.id} />}
        </div>
      </div>
      <Notifications />
      <ConfirmDialog />
    </div>
  );
}
