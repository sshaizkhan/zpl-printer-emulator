import { useStore } from './store';

export async function copyText(text) {
  const { notify } = useStore.getState();
  try {
    await navigator.clipboard.writeText(text); // only exists on HTTPS and localhost
    notify('Copied', 'success');
  } catch {
    notify('Your browser does not allow copying on this page. Select the text and copy it yourself.', 'warning');
  }
}

/** ZPL that is copied from source code has its line breaks as \n. Those before a command become real ones. */
export const unescapeLines = (text) =>
  text.replace(/(?:\\[rn])+(?=\s*(?:[\^~]|$))/g, (escapes) => escapes.replace(/\\r\\n|\\[rn]/g, '\n'));
