const path = require('path');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { updateElectronApp } = require('update-electron-app');
const { render } = require('./core');

const isDevelopment = process.env.NODE_ENV === 'development';

// The Windows installer starts the app to create or remove shortcuts
if (require('electron-squirrel-startup')) return app.quit();

if (isDevelopment) require('electron-reload')(__dirname, { hardResetMethod: 'exit' });

// Electron cannot update on Linux, and on macOS only an app that is signed
if (process.platform === 'win32') updateElectronApp();

let win;

function createWindow() {
  win = new BrowserWindow({
    width: isDevelopment ? 785 : 535,
    height: 765,
    frame: false,
    icon: path.join(__dirname, 'icons/512x512.png'),
    // The printers run in the page, which is part of the app and shows no other content
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  win.loadFile('ZPLPrinter/main.html');
}

// Resolves to a path, or to undefined when the user cancels
async function choosePath(options) {
  const { filePaths } = await dialog.showOpenDialog(win, options);
  return filePaths[0];
}

ipcMain.handle('choose-folder', () => choosePath({ properties: ['openDirectory'] }));
ipcMain.handle('choose-file', () =>
  choosePath({
    properties: ['openFile'],
    filters: [{ name: 'Raw Print', extensions: ['zpl', 'raw', 'bin', 'txt', 'print'] }],
  })
);

// Labels are rendered here because the renderer cannot be loaded in the page
ipcMain.handle('render', async (event, zpl, settings, options) => {
  try {
    return { image: await render(zpl, settings, { ...options, labelaryUrl: process.env.LABELARY_URL }) };
  } catch (error) {
    return { error: error.message };
  }
});

app.whenReady().then(createWindow);
