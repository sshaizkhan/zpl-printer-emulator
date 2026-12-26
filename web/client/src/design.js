import { create } from 'zustand';

const STORAGE_KEY = 'design';
const MAX_STEPS = 100; // to undo
const TYPING_MS = 1000; // changes of the same kind within this time are undone together

const snapshotOf = ({ name, zpl, values }) => ({ name, zpl, values });

function savedDesign() {
  try {
    const { name, zpl, values } = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return typeof zpl === 'string' ? { name, zpl, values } : null;
  } catch {
    return null;
  }
}

let lastChange = {}; // its kind and time

/** The label in the designer. Its ZPL is all there is: elements are read from it, see @core/designer/parse.mjs. */
export const useDesign = create((set, get) => ({
  name: '',
  zpl: null, // null before the first visit
  values: {}, // of the variables, by name
  ...savedDesign(),
  selection: [], // indexes of fields
  opened: 0, // counts the designs that were opened
  past: [],
  future: [],

  // The way it is shown
  unit: localStorage.getItem('designUnit') ?? 'mm', // or in, dots
  zoom: null, // pixels per dot, null to fit
  snaps: true,
  showsZpl: true,

  /** Change the design. Changes with the same kind that follow each other are one step to undo. */
  change: (changes, { kind = null, selection } = {}) => {
    const { past, ...state } = get();
    const isSame = kind && kind === lastChange.kind && Date.now() - lastChange.time < TYPING_MS;
    lastChange = { kind, time: Date.now() };
    set({
      ...changes,
      selection: selection ?? state.selection,
      past: isSame ? past : [...past, snapshotOf(state)].slice(-MAX_STEPS),
      future: [],
    });
  },
  setZpl: (zpl, options) => {
    if (zpl !== get().zpl) get().change({ zpl }, options);
    else if (options?.selection) set({ selection: options.selection });
  },
  setValue: (name, value) => get().change({ values: { ...get().values, [name]: value } }, { kind: `value ${name}` }),
  /** Open another design. It can be undone too. */
  open: ({ name = '', zpl, values = {} }) => {
    get().change({ name, zpl, values }, { selection: [] });
    set(({ opened }) => ({ opened: opened + 1 }));
  },

  undo: () => {
    const { past, future } = get();
    if (!past.length) return;
    lastChange = {};
    set({ ...past.at(-1), past: past.slice(0, -1), future: [snapshotOf(get()), ...future], selection: [] });
  },
  redo: () => {
    const { past, future } = get();
    if (!future.length) return;
    lastChange = {};
    set({ ...future[0], past: [...past, snapshotOf(get())], future: future.slice(1), selection: [] });
  },

  select: (selection) => set({ selection }),
  setUnit: (unit) => {
    localStorage.setItem('designUnit', unit);
    set({ unit });
  },
  setZoom: (zoom) => set({ zoom }),
  toggle: (name) => set((state) => ({ [name]: !state[name] })), // snaps or showsZpl
}));

let saveTimer;
useDesign.subscribe((state, before) => {
  if (state.zpl === before.zpl && state.name === before.name && state.values === before.values) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshotOf(state)));
    } catch {
      // It is too large to be kept, which only matters after a reload
    }
  }, 300);
});
