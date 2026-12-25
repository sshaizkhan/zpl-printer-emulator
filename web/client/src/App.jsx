import { useEffect } from 'react';
import DesignerTab from './components/designer/DesignerTab';
import Header from './components/layout/Header';
import PrinterTab from './components/printer/PrinterTab';
import Notifications from './components/ui/Notifications';
import { useServerState } from './socket';
import { useActivePrinter, useStore } from './store';

export default function App() {
  useServerState();
  const activeTab = useStore((state) => state.activeTab);
  const darkMode = useStore((state) => state.darkMode);
  const printer = useActivePrinter();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  if (!printer) return <p className="p-6 text-sm text-gray-500">Connecting to the server...</p>;
  return (
    <div className="flex h-full flex-col">
      <Header />
      <main className="flex-1 overflow-hidden">{activeTab === 'printer' ? <PrinterTab /> : <DesignerTab />}</main>
      <Notifications />
    </div>
  );
}
