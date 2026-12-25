import { create } from 'zustand';

const MAX_LABELS = 50; // the server keeps as many
const MAX_NOTIFICATIONS = 5;

let lastNotificationId = 0;

// Keep the selected printer if it still exists
const selectExisting = (printers, printerId) =>
  printers.some(({ id }) => id === printerId) ? printerId : (printers[0]?.id ?? null);

export const useStore = create((set, get) => ({
  // What the server knows. socket.js keeps it up to date.
  printers: [],
  tcpStatuses: {}, // by printer ID, like the next two
  printStatuses: {},
  labels: {},

  setServerState: ({ printers, tcpStatuses, printStatuses, labelHistories }) =>
    set((state) => ({
      printers,
      tcpStatuses,
      printStatuses,
      labels: labelHistories,
      activePrinterId: selectExisting(printers, state.activePrinterId),
    })),

  setPrinters: (printers) =>
    set((state) => ({ printers, activePrinterId: selectExisting(printers, state.activePrinterId) })),

  setSettings: (printerId, settings) =>
    set((state) => ({ printers: state.printers.map((printer) => (printer.id === printerId ? settings : printer)) })),

  setTcpStatus: (printerId, status) => set((state) => ({ tcpStatuses: { ...state.tcpStatuses, [printerId]: status } })),

  setPrintStatus: (printerId, status) =>
    set((state) => ({ printStatuses: { ...state.printStatuses, [printerId]: status } })),

  // update gets the labels of the printer, newest first, and returns the new ones
  updateLabels: (printerId, update) =>
    set((state) => ({
      labels: { ...state.labels, [printerId]: update(state.labels[printerId] ?? []).slice(0, MAX_LABELS) },
    })),

  // State of the user interface
  activePrinterId: null,
  activeTab: 'printer',
  darkMode: localStorage.getItem('darkMode') !== 'false',
  notifications: [],

  selectPrinter: (activePrinterId) => set({ activePrinterId }),
  selectTab: (activeTab) => set({ activeTab }),

  toggleDarkMode: () => {
    const darkMode = !get().darkMode;
    localStorage.setItem('darkMode', darkMode);
    set({ darkMode });
  },

  // type: success, info, warning or error
  notify: (text, type = 'info') =>
    set((state) => ({
      notifications: [{ id: ++lastNotificationId, text, type }, ...state.notifications].slice(0, MAX_NOTIFICATIONS),
    })),

  dismissNotification: (id) =>
    set((state) => ({ notifications: state.notifications.filter((notification) => notification.id !== id) })),
}));

/** The settings of the selected printer. Only for components that are shown once the server state is there. */
export const useActivePrinter = () =>
  useStore(({ printers, activePrinterId }) => printers.find(({ id }) => id === activePrinterId));

/** Run a request, and show the reason if it fails. Resolves to true when it succeeded. */
export async function attempt(action, failure) {
  try {
    await action();
    return true;
  } catch (err) {
    useStore.getState().notify(`${failure}: ${err.message}`, 'error');
    return false;
  }
}
