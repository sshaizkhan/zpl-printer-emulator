import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { getLogin } from './api';
import { HANDLERS } from './server-events';
import { useStore } from './store';

// When the server is down, the socket keeps trying and this is called again
const updateLogin = () => getLogin().then(useStore.getState().setLogin, () => {});

const CONNECTION_HANDLERS = {
  connect: updateLogin,
  connect_error: updateLogin,
  disconnect: updateLogin, // the session may have ended
};

/** Keeps the store in step with the server. The server sends its whole state on every connection. */
export function useServerState() {
  const loggedIn = useStore((state) => state.login.loggedIn);
  useEffect(() => {
    if (!loggedIn) return;
    const socket = io();
    for (const [event, handler] of Object.entries({ ...CONNECTION_HANDLERS, ...HANDLERS })) socket.on(event, handler);
    return () => socket.disconnect();
  }, [loggedIn]);
}
