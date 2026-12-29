import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { getLogin } from './api';
import { HANDLERS } from './server-events';
import { useStore } from './store';

const ANSWER_MS = 10000;

// When the server is down, the socket keeps trying and this is called again
const updateLogin = () => getLogin().then(useStore.getState().setLogin, () => {});

const CONNECTION_HANDLERS = {
  connect: () => {
    const { connected, notify } = useStore.getState();
    if (!connected) notify('Connected to the server again', 'success');
    useStore.setState({ connected: true });
    updateLogin();
  },
  connect_error: updateLogin,
  disconnect: () => {
    useStore.setState({ connected: false });
    updateLogin().then(() => {
      // It does not try again by itself after the server has ended the session. The browser can have a newer one.
      if (useStore.getState().login.loggedIn && socket && !socket.active) socket.connect();
    });
  },
};

let socket = null; // while logged in

async function ask(event, ...args) {
  if (!socket?.connected) throw new Error('Could not reach the server');
  const { error } = await socket.timeout(ANSWER_MS).emitWithAck(event, ...args);
  if (error) throw new Error(error);
}

/** Change settings of a printer until the example ends. The server puts them back, also when this page is gone. */
export const changeForExample = (printerId, settings) => ask('example-settings', printerId, settings);
export const endExample = async () => {
  if (socket?.connected) await ask('example-end'); // without the connection, it has ended
};

/** Keeps the store in step with the server. The server sends its whole state on every connection. */
export function useServerState() {
  const loggedIn = useStore((state) => state.login.loggedIn);
  useEffect(() => {
    if (!loggedIn) return;
    socket = io();
    for (const [event, handler] of Object.entries({ ...CONNECTION_HANDLERS, ...HANDLERS })) socket.on(event, handler);
    return () => {
      socket.off(); // logged out is not the same as cut off
      socket.disconnect();
      socket = null;
      useStore.setState({ connected: true });
    };
  }, [loggedIn]);
}
