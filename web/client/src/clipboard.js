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
