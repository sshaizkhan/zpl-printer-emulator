import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { useStore } from './store';

const { setServerState, setPrinters, setSettings, setTcpStatus, setPrintStatus, updateLabels, notify } =
  useStore.getState();

// The events are described in docs/api.md
const HANDLERS = {
  'printers-state': setServerState,
  'printers-updated': ({ printers }) => setPrinters(printers),
  'config-updated': ({ printerId, configs }) => setSettings(printerId, configs),
  'tcp-status': ({ printerId, ...status }) => setTcpStatus(printerId, status),
  'print-status': ({ printerId, ...status }) => setPrintStatus(printerId, status),
  label: (label) => updateLabels(label.printerId, (labels) => [label, ...labels]),
  'label-removed': ({ printerId, labelId }) =>
    updateLabels(printerId, (labels) => labels.filter(({ id }) => id !== labelId)),
  'labels-cleared': ({ printerId }) => updateLabels(printerId, () => []),
  notification: ({ text, type }) => notify(text, type),
};

/** Keeps the store in step with the server. The server sends its whole state on every connection. */
export function useServerState() {
  useEffect(() => {
    const socket = io();
    for (const [event, handler] of Object.entries(HANDLERS)) socket.on(event, handler);
    return () => socket.disconnect();
  }, []);
}
