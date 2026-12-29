import { create } from 'zustand';
import { DELIMITERS, parse } from '@core/designer/parse.mjs';
import { Prefixes } from '@core/prefixes.js';
import { keepActive, keepDesigns, newKey, readDesigns } from './kept-designs';
import { remember } from './storage';
import { useStore } from './store';

const MAX_STEPS = 100; // to undo
const TYPING_MS = 1000; // changes of the same kind within this time are undone together

const snapshotOf = ({ name, zpl, values, delimiters }) => ({ name, zpl, values, delimiters });

/** ZPL with the usual prefixes, which is what the designer can read and write: { zpl, toOriginal }. */
export const withUsualPrefixes = (zpl) => new Prefixes().normalize(zpl);

// Drivers send a label that only has settings before the one that is printed
const firstWithFields = (zpl) =>
  Math.max(
    parse(withUsualPrefixes(zpl).zpl).findIndex(({ fields }) => fields.length),
    0
  );

let lastId = 0;

/** A tab with a design. Its ZPL is all there is: elements are read from it, see @core/designer/parse.mjs. */
const newTab = ({
  key = newKey(),
  name = '',
  zpl,
  values = {},
  delimiters = DELIMITERS,
  table = null,
  isSaved = true,
  isStart = false,
}) => {
  const text = zpl?.replace(/\r\n?/g, '\n') ?? null; // the editor only has these line breaks
  return {
    id: ++lastId,
    key, // in the storage of the browser
    name,
    zpl: text, // null before the first visit
    values, // of the variables, by name
    delimiters, // of the variables
    // Rows for the variables: { fileName, columns, rows, mapping, row }, where mapping has a column by variable
    table,
    savedZpl: isSaved ? text : null,
    isStart, // comes from a template, so nothing is lost without it
    selection: [], // indexes of fields
    labelNumber: firstWithFields(text ?? ''),
    rotation: 0, // of the view, in quarters
    zoom: null, // pixels per dot, null to fit
    past: [],
    future: [],
  };
};
const TAB_KEYS = Object.keys(newTab({}));
const tabOf = (state) => Object.fromEntries(TAB_KEYS.map((key) => [key, state[key]]));

function savedTabs() {
  // Several tabs of the browser can each have started with the same template
  const saved = readDesigns().filter(
    ({ isStart, zpl }, i, all) => !isStart || all.findIndex((other) => other.zpl === zpl) === i
  );
  const tabs = saved.length ? saved.map(newTab) : [newTab({})];
  const active = saved.findIndex(({ isActive }) => isActive);
  return { tabs, ...tabs[Math.max(active, 0)] };
}

let lastChange = {}; // its kind and time

/**
 * The designs that are open. The state has the fields of the one that is shown, see newTab(). Its entry in tabs is
 * only up to date after tabsOf().
 */
export const useDesign = create((set, get) => {
  const show = (tab, tabs) => {
    lastChange = {};
    set(({ opened }) => ({ ...tab, tabs, opened: opened + 1 }));
  };

  return {
    ...savedTabs(),
    opened: 0, // counts how often another design was shown
    tooLarge: {}, // to be kept by the browser, see keepDesigns()

    unit: localStorage.getItem('designUnit') ?? 'mm', // or in, dots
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

    /** Open a design in a new tab, or in the current one if it only has a template. */
    open: (design) => {
      const state = get();
      const tab = newTab(design);
      const isUntouched =
        state.zpl === null || (state.isStart && !state.past.length && !state.future.length && !isChanged(state));
      show(tab, [...tabsOf(state).filter(({ id }) => !isUntouched || id !== state.id), tab]);
    },
    selectTab: (id) => {
      const state = get();
      const tabs = tabsOf(state);
      const tab = tabs.find((other) => other.id === id);
      if (tab && id !== state.id) show(tab, tabs);
    },
    closeTab: (id) => {
      const state = get();
      const all = tabsOf(state);
      const index = all.findIndex((tab) => tab.id === id);
      const tabs = all.filter((tab) => tab.id !== id);
      if (!tabs.length) tabs.push(newTab({ zpl: '', isStart: true }));
      if (id === state.id) show(tabs[Math.min(index, tabs.length - 1)], tabs);
      else set({ tabs });
    },
    markSaved: () => set(({ zpl }) => ({ savedZpl: zpl })),

    setTable: (table) => set({ table }),
    select: (selection) => set({ selection }),
    showLabel: (labelNumber) => set({ labelNumber }),
    rotate: () => set(({ rotation }) => ({ rotation: (rotation + 1) % 4, zoom: null })),
    setUnit: (unit) => {
      remember('designUnit', unit);
      set({ unit });
    },
    setZoom: (zoom) => set({ zoom }),
    toggle: (name) => set((state) => ({ [name]: !state[name] })), // snaps or showsZpl
  };
});

/** All tabs as they are now. */
export const tabsOf = (state) => state.tabs.map((tab) => (tab.id === state.id ? tabOf(state) : tab));

/** Whether a design has changes that were not saved in a file. */
export const isChanged = ({ zpl, savedZpl }) => zpl !== savedZpl && !!zpl?.trim();

/** The values of the variables, where those of the row that is shown count more. */
export function valuesOf({ values, table }, row = table?.row) {
  const typed = Object.fromEntries(Object.entries(values).filter(([, value]) => value));
  if (!table) return typed;
  const fromRow = Object.entries(table.mapping).map(([name, column]) => [name, table.rows[row][column]]);
  return { ...typed, ...Object.fromEntries(fromRow) };
}

const toKept = (tab) => ({
  ...snapshotOf(tab),
  table: tab.table,
  isSaved: !isChanged(tab),
  isStart: tab.isStart && !tab.past.length && !isChanged(tab),
});

function save() {
  const state = useDesign.getState();
  const all = tabsOf(state).filter(({ zpl }) => zpl !== null);
  const { tooLarge, copies } = keepDesigns(Object.fromEntries(all.map((tab) => [tab.key, toKept(tab)])));
  useDesign.setState({ tooLarge });
  if (Object.keys(copies).length) {
    useDesign.setState({ ...copies[state.key], tabs: state.tabs.map((tab) => ({ ...tab, ...copies[tab.key] })) });
    const names = Object.values(copies).map(({ name }) => `“${name}”`);
    const text = `Another tab of the browser has changed the same label. Yours is now ${names.join(', ')}.`;
    useStore.getState().notify(text, 'warning');
  }
  if (state.zpl !== null) keepActive(useDesign.getState().key);
}

const KEPT = ['id', 'name', 'zpl', 'values', 'delimiters', 'table', 'savedZpl', 'tabs'];
let saveTimer = null;
useDesign.subscribe((state, before) => {
  if (KEPT.every((key) => state[key] === before[key])) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    save();
  }, 300);
});
save(); // what an older version has kept
addEventListener('pagehide', () => {
  if (saveTimer === null) return;
  clearTimeout(saveTimer);
  save();
});
