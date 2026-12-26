// What the web interface can do only in the desktop app
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  /** Resolves to a path, or to undefined when the user cancels. */
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
});
