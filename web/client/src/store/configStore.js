import { create } from 'zustand';

// Keep the user's selection if that printer still exists, otherwise fall back
const resolveActiveId = (printers, preferredId, fallbackId) =>
  [preferredId, fallbackId].find((id) => printers.some((p) => p.id === id)) || printers[0]?.id || null;

const useConfigStore = create((set, get) => ({
  // Multi-printer state
  printers: [],
  activePrinterId: null,
  tcpStatuses: {},
  printStatuses: {},
  labelsByPrinter: {},

  // Shared state
  notifications: [],
  activeTab: 'printer',
  darkMode: localStorage.getItem('darkMode') !== 'false',

  // ── Printer management ──────────────────────────────────────────
  setPrintersState: ({ printers, activePrinterId, tcpStatuses, printStatuses, labelHistories }) =>
    set((s) => ({
      printers,
      activePrinterId: resolveActiveId(printers, s.activePrinterId, activePrinterId),
      tcpStatuses: tcpStatuses || {},
      printStatuses: printStatuses || {},
      labelsByPrinter: labelHistories || {},
    })),

  setPrinters: (printers) =>
    set((s) => ({
      printers,
      activePrinterId: resolveActiveId(printers, s.activePrinterId),
    })),

  setActivePrinterId: (id) => set({ activePrinterId: id }),

  getActivePrinter: () => {
    const { printers, activePrinterId } = get();
    return printers.find((p) => p.id === activePrinterId) || printers[0] || {};
  },

  // ── Config per printer ──────────────────────────────────────────
  // Returns true when saved; otherwise shows the server's reason
  savePrinterConfig: async (printerId, configs) => {
    let error = 'Could not reach the server';
    try {
      const res = await fetch(`/api/printers/${printerId}/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(configs),
      });
      if (res.ok) return true;
      error = (await res.json().catch(() => ({}))).error || `Server error (${res.status})`;
    } catch (e) {
      // keep the default message
    }
    get().addNotification({ text: `Settings not saved: ${error}`, type: 'error' });
    return false;
  },

  updatePrinterConfig: (printerId, configs) =>
    set((s) => ({
      printers: s.printers.map((p) => (p.id === printerId ? { ...p, ...configs } : p)),
    })),

  // ── TCP status per printer ──────────────────────────────────────
  setTcpStatus: (printerId, status) =>
    set((s) => ({
      tcpStatuses: { ...s.tcpStatuses, [printerId]: status },
    })),

  setPrintStatus: (printerId, status) =>
    set((s) => ({
      printStatuses: { ...s.printStatuses, [printerId]: status },
    })),

  // ── Labels per printer ──────────────────────────────────────────
  addLabel: (printerId, label) =>
    set((s) => ({
      labelsByPrinter: {
        ...s.labelsByPrinter,
        [printerId]: [label, ...(s.labelsByPrinter[printerId] || [])].slice(0, 50),
      },
    })),

  setLabels: (printerId, labels) =>
    set((s) => ({
      labelsByPrinter: { ...s.labelsByPrinter, [printerId]: labels },
    })),

  removeLabel: (printerId, labelId) =>
    set((s) => ({
      labelsByPrinter: {
        ...s.labelsByPrinter,
        [printerId]: (s.labelsByPrinter[printerId] || []).filter((l) => l.id !== labelId),
      },
    })),

  clearLabels: (printerId) =>
    set((s) => ({
      labelsByPrinter: { ...s.labelsByPrinter, [printerId]: [] },
    })),

  // ── Notifications (global) ──────────────────────────────────────
  addNotification: (notification) =>
    set((s) => ({
      notifications: [
        { ...notification, id: Date.now() + Math.random() },
        ...s.notifications,
      ].slice(0, 20),
    })),

  removeNotification: (id) =>
    set((s) => ({
      notifications: s.notifications.filter((n) => n.id !== id),
    })),

  // ── Shared UI state ─────────────────────────────────────────────
  setActiveTab: (tab) => set({ activeTab: tab }),

  toggleDarkMode: () =>
    set((s) => {
      const newMode = !s.darkMode;
      localStorage.setItem('darkMode', newMode);
      return { darkMode: newMode };
    }),
}));

export default useConfigStore;
