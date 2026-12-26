import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { getLogin } from './api';
import { useStore } from './store';

const { setServerState, setPrinters, setSettings, setTcpStatus, setPrintStatus, updateLabels, setLogin, notify } =
  useStore.getState();

// When the server is down, the socket keeps trying and this is called again
const updateLogin = () => getLogin().then(setLogin, () => {});

// The events are described in docs/api.md
const HANDLERS = {
  connect: updateLogin,
  connect_error: updateLogin,
  disconnect: updateLogin, // the session may have ended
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
  const loggedIn = useStore((state) => state.login.loggedIn);
  useEffect(() => {
    if (!loggedIn) return;
    const socket = io();
    for (const [event, handler] of Object.entries(HANDLERS)) socket.on(event, handler);
    return () => socket.disconnect();
  }, [loggedIn]);
}
