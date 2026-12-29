// Replaces src/socket.js in the online demo
import { useEffect } from 'react';
import { SHIPPING_LABEL } from '../samples';
import { HANDLERS } from '../server-events';
import { attempt, useStore } from '../store';
import { print, renderPreview } from './api';
import { call, listen } from './connection';

export const changeForExample = (printerId, settings) => call('changeForExample', printerId, settings);
export const endExample = () => call('endExample');

/** Keeps the store in step with the printers in the worker. */
export function useServerState() {
  useEffect(() => {
    listen((event, data) => HANDLERS[event](data));
    start();
  }, []);
}

// Shows what the emulator does: a printed label, with its ZPL beside it where there is room.
// This also loads the renderer, which is large, once the page can be seen.
async function start() {
  const state = await call('snapshot');
  const [printer] = state.printers;
  const showsLabels = useStore.getState().activeTab === 'labels'; // and not an example that the address links to
  HANDLERS['printers-state'](state);
  useStore.setState({ loading: true });
  if (showsLabels) {
    const hasRoom = matchMedia('(min-width: 1280px)').matches;
    useStore.setState({ zpl: SHIPPING_LABEL, openPanel: hasRoom ? 'send' : null });
    await attempt(() => print(printer.id, SHIPPING_LABEL), 'Not printed');
  } else {
    await attempt(() => renderPreview(SHIPPING_LABEL, printer), 'The renderer was not loaded');
  }
  useStore.setState({ loading: false });
}
