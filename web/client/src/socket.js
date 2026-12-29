import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { getLogin } from './api';
import { HANDLERS } from './server-events';
import { useStore } from './store';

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
    updateLogin(); // the session may have ended
  },
};

/** Keeps the store in step with the server. The server sends its whole state on every connection. */
export function useServerState() {
  const loggedIn = useStore((state) => state.login.loggedIn);
  useEffect(() => {
    if (!loggedIn) return;
    const socket = io();
    for (const [event, handler] of Object.entries({ ...CONNECTION_HANDLERS, ...HANDLERS })) socket.on(event, handler);
    return () => {
      socket.off(); // logged out is not the same as cut off
      socket.disconnect();
      useStore.setState({ connected: true });
    };
  }, [loggedIn]);
}
