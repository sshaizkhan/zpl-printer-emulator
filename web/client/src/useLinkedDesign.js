import { useEffect } from 'react';
import { fromLink, isLink } from '@core/designer/link.mjs';
import { useDesign } from './design';
import { useStore } from './store';

let reading = ''; // in development, React runs effects twice

async function open() {
  const { hash } = location;
  if (!isLink(hash) || hash === reading) return;
  reading = hash;
  const { notify, selectTab } = useStore.getState();
  try {
    const design = await fromLink(hash);
    if (!design.zpl.trim()) throw new Error('It has no ZPL');
    // It is in no file yet
    useDesign.getState().open({ ...design, name: design.name || 'Linked label', isSaved: false });
    selectTab('designer'); // which also removes it from the address
  } catch {
    notify('The label in this link is damaged. Links that were cut off cannot be opened.', 'error');
  }
  reading = '';
}

/** Opens the label in the address in the designer, see @core/designer/link.mjs. */
export function useLinkedDesign() {
  useEffect(() => {
    open();
    addEventListener('hashchange', open);
    return () => removeEventListener('hashchange', open);
  }, []);
}
