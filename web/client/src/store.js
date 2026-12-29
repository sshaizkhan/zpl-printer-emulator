import { create } from 'zustand';
import { EXAMPLES } from './examples';
import { recall, remember } from './storage';

const MAX_LABELS = 50; // the server keeps as many
const MAX_NOTIFICATIONS = 5;

export const NO_LABELS = []; // always the same, so that nothing is drawn again

let lastNotificationId = 0;

const savedTornAt = () => recall('tornAt') ?? {};

// Keep the selected printer if it still exists
const selectExisting = (printers, printerId) =>
  printers.some(({ id }) => id === printerId) ? printerId : (printers[0]?.id ?? null);

// The user's choice, or else that of their system
const initialDarkMode = () => {
  const choice = localStorage.getItem('darkMode');
  return choice ? choice === 'true' : matchMedia('(prefers-color-scheme: dark)').matches;
};

// The example that the address links to, such as #examples/host-status
const linkedExample = () => EXAMPLES.find(({ id }) => location.hash === `#examples/${id}`)?.id;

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

  // Without a login, the server refuses the connection. socket.js then asks it for the reason.
  login: { required: false, loggedIn: true },
  setLogin: (login) => set({ login }),

  connected: true, // false when the server is gone, and all of the above is old

  // State of the user interface
  activePrinterId: null,
  activeTab: linkedExample() ? 'examples' : 'labels', // or designer
  exampleId: linkedExample() ?? EXAMPLES[0].id,
  openPanel: null, // send, faults, settings or diagnostics
  zpl: '', // what the user is about to send
  darkMode: initialDarkMode(),
  tornAt: savedTornAt(), // by printer ID: labels up to this timestamp do not hang out of the printer any more
  confirmation: null,
  notifications: [],
  loading: false, // the renderer, in the online demo
  quiet: false, // only show warnings and errors

  selectPrinter: (activePrinterId) => set({ activePrinterId }),
  selectTab: (activeTab) => {
    if (activeTab === 'examples') get().selectExample(get().exampleId);
    else history.replaceState(null, '', location.pathname);
    set({ activeTab });
  },
  // The address then links to the example
  selectExample: (exampleId) => {
    history.replaceState(null, '', `#examples/${exampleId}`);
    set({ exampleId });
  },
  tearOff: ({ printerId, timestamp }) =>
    set((state) => {
      // With what other tabs of the browser have torn off meanwhile
      const tornAt = { ...state.tornAt, ...savedTornAt(), [printerId]: timestamp };
      remember('tornAt', JSON.stringify(tornAt));
      return { tornAt };
    }),
  togglePanel: (panel) => set(({ openPanel }) => ({ openPanel: openPanel === panel ? null : panel })),
  setZpl: (zpl) => set({ zpl }),
  editZpl: (zpl) => set({ zpl, openPanel: 'send' }),

  // Ask the user before something is lost. Resolves to true when they agree.
  confirm: (question, action) =>
    new Promise((resolve) => {
      const answer = (agreed) => {
        set({ confirmation: null });
        resolve(agreed);
      };
      set({ confirmation: { question, action, answer } });
    }),

  toggleDarkMode: () => {
    const darkMode = !get().darkMode;
    remember('darkMode', darkMode);
    set({ darkMode });
  },

  setQuiet: (quiet) => set({ quiet }),

  // type: success, info, warning or error
  notify: (text, type = 'info') => {
    if (get().quiet && ['success', 'info'].includes(type)) return;
    set((state) => ({
      notifications: [{ id: ++lastNotificationId, text, type }, ...state.notifications].slice(0, MAX_NOTIFICATIONS),
    }));
  },

  dismissNotification: (id) =>
    set((state) => ({ notifications: state.notifications.filter((notification) => notification.id !== id) })),
}));

/** The settings of the selected printer. Only for components that are shown once the server state is there. */
export const useActivePrinter = () =>
  useStore(({ printers, activePrinterId }) => printers.find(({ id }) => id === activePrinterId));

/** Whether a printer accepts connections, as far as the page can know. */
export const useRunning = (printerId) =>
  useStore(({ connected, tcpStatuses }) => connected && !!tcpStatuses[printerId]?.running);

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
