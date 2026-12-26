const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const waiting = new Map(); // requests without an answer, by ID
let lastId = 0;
let onEvent = () => {};

worker.addEventListener('message', ({ data: { id, result, error, event, data } }) => {
  if (event) {
    onEvent(event, data);
    return;
  }
  const { resolve, reject } = waiting.get(id);
  waiting.delete(id);
  if (error === undefined) resolve(result);
  else reject(new Error(error));
});

/** Run a function of the worker. */
export const call = (name, ...args) =>
  new Promise((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, name, args });
  });

/** handler gets the name and the data of every event that the server would send. */
export const listen = (handler) => (onEvent = handler);
