/**
 * Keeps the designs in the storage of the browser. Each one has a key of its own, so that several tabs of the browser
 * do not overwrite each other's designs, and small ones still fit when a large one does not.
 */
import { recall, remember } from './storage';

const PREFIX = 'design:';
const OLD_KEYS = ['designs', 'design']; // up to 6.16 for all designs, and up to 6.9 for a single one

// What this page has last read or written, by key: { text } as it is in the storage, for { design }, also as text
const kept = new Map();

let lastTime = 0;

/** A key for a new design. They sort in the order in which they were made. */
export function newKey() {
  lastTime = Math.max(Date.now(), lastTime + 1);
  return `${PREFIX}${lastTime}-${Math.random().toString(36).slice(2, 10)}`;
}

// Removes them, because there may not be enough room for both
function takeOldDesigns() {
  const [all, single] = OLD_KEYS.map(recall);
  for (const key of OLD_KEYS) localStorage.removeItem(key);
  const designs = all?.tabs?.length ? all.tabs : [single && { ...single, isSaved: false }];
  return designs.map((design, i) => ({ ...design, key: newKey(), isActive: i === all?.active }));
}

/** The designs of all tabs of the browser: { key, isActive, ... }. Those of older versions have to be kept again. */
export function readDesigns() {
  const keys = Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
  const actives = [sessionStorage, localStorage].map((storage) => storage.getItem('activeDesign'));
  const active = actives.find((key) => keys.includes(key));
  const designs = keys.sort().map((key) => {
    const text = localStorage.getItem(key);
    kept.set(key, { text, design: text });
    return { ...recall(key), key, isActive: key === active };
  });
  return [...designs, ...takeOldDesigns()].filter(({ zpl }) => typeof zpl === 'string');
}

/** Which design to show first after a reload of this tab, and in a new one. */
export function keepActive(key) {
  sessionStorage.setItem('activeDesign', key);
  remember('activeDesign', key);
}

function write(key, design, whole) {
  const texts = design.table ? [whole, JSON.stringify({ ...design, table: null })] : [whole];
  const text = texts.find((each) => remember(key, each));
  if (text) kept.set(key, { text, design: whole });
}

// Closed in this tab. If another tab has changed it since, it stays for that one.
function forgetOthers(designs) {
  for (const [key, { text }] of kept) {
    if (key in designs) continue;
    if (localStorage.getItem(key) === text) localStorage.removeItem(key);
    kept.delete(key);
  }
}

/**
 * Keep the open designs, by key, and forget those that were closed. Returns
 * - tooLarge: what does not fit, by key: 'label' or only its 'table'
 * - copies: { key, name } by the key before, of designs that another tab of the browser has changed too
 */
export function keepDesigns(designs) {
  const tooLarge = {};
  const copies = {};
  forgetOthers(designs);
  // Those without their table come last, because the others can have made room for it
  const isWithoutTable = ([key]) => kept.has(key) && kept.get(key).text !== kept.get(key).design;
  const entries = Object.entries(designs).sort((a, b) => isWithoutTable(a) - isWithoutTable(b));
  for (let [key, design] of entries) {
    let whole = JSON.stringify(design);
    const stored = localStorage.getItem(key);
    const isSame = stored === null || stored === (kept.get(key)?.text ?? null);
    const hasChanged = whole !== kept.get(key)?.design;
    if (hasChanged && !isSame) {
      const copy = { key: newKey(), name: `${design.name || 'Untitled label'} (2)` };
      copies[key] = copy;
      kept.delete(key);
      ({ key } = copy);
      design = { ...design, name: copy.name };
      whole = JSON.stringify(design);
    }
    // Also when only the table did not fit before
    if (hasChanged || (isSame && whole !== kept.get(key).text)) write(key, design, whole);
    if (kept.get(key)?.design !== whole) tooLarge[key] = 'label';
    else if (kept.get(key).text !== whole) tooLarge[key] = 'table';
  }
  return { tooLarge, copies };
}
