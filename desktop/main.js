/** The desktop app: runs the web server on this computer and shows the web interface in a window. */
const { randomBytes } = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const { updateElectronApp } = require('update-electron-app');
const { createStore } = require('../web/server/config-store');
const { createWebServer } = require('../web/server/server');
const { parseOldSettings } = require('./old-settings');

// The Windows installer starts the app to create or remove shortcuts
if (require('electron-squirrel-startup')) return app.quit();

// A second app would use the same settings and ports, so it only shows the first one
if (!app.requestSingleInstanceLock()) return app.quit();

// Electron cannot update on Linux, and on macOS only an app that is signed
if (process.platform === 'win32') updateElectronApp();

let win;
let store; // of the settings, see config-store.js

app.on('second-instance', () => {
  if (win?.isMinimized()) win.restore();
  win?.focus();
});
app.on('window-all-closed', () => {
  if (win) app.quit(); // not after the hidden window that reads the old settings
});

// Finish what is still being saved
app.on('will-quit', async (event) => {
  if (!store?.files.saving && !store?.waiting.saving) return;
  event.preventDefault();
  await store.finish();
  app.quit();
});

ipcMain.handle('choose-folder', async () => {
  const { filePaths } = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return filePaths[0]; // undefined when the user cancels
});

/** Resolves to the printers of an older version, or to an empty list. They also stay where they are. */
async function readOldSettings(defaults) {
  const reader = new BrowserWindow({ show: false });
  try {
    // Every file has the same localStorage
    await reader.loadFile(path.join(__dirname, 'old-settings.html'));
    return parseOldSettings(await reader.webContents.executeJavaScript('({ ...localStorage })'), defaults);
  } catch (err) {
    console.error('Failed to read the old settings:', err.message);
    return [];
  } finally {
    reader.destroy();
  }
}

const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });

// The port stays the same if it is free, because the page keeps its own settings, such as dark mode, by address
async function listenOnSavedPort(server, file) {
  const saved = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0;
  const port = await listen(server, saved || 0).catch(() => listen(server, 0));
  if (port !== saved) fs.writeFileSync(file, String(port));
  return port;
}

async function startServer() {
  const folder = app.getPath('userData');
  store = createStore({
    file: path.join(folder, 'printers.json'),
    defaults: { path: path.join(app.getPath('documents'), 'ZPL labels') },
    firstPrinter: { isOn: true },
  });
  if (!store.exists()) {
    const printers = await readOldSettings(store.defaults);
    if (printers.length) store.save(printers);
  }

  // Only this window knows the key, so that no web page or other program can control the printers
  const key = randomBytes(32).toString('hex');
  const { server, printers } = createWebServer({
    store,
    key,
    labelaryUrl: process.env.LABELARY_URL,
    licenses: path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '..'), 'licenses'),
  });
  const port = await listenOnSavedPort(server, path.join(folder, 'port'));
  const address = `127.0.0.1:${port}`;
  const urls = [`http://${address}/*`, `ws://${address}/*`];
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls }, ({ requestHeaders }, send) =>
    send({ requestHeaders: { ...requestHeaders, 'X-App-Key': key } })
  );
  printers.startAll();
  return `http://${address}/`;
}

function openWindow(url) {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 480,
    minHeight: 480,
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../icons/512x512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.once('ready-to-show', () => win.show());
  // The window shows nothing but the app. Links to other sites open in the browser.
  win.webContents.setWindowOpenHandler((details) => {
    if (/^https?:/.test(details.url)) shell.openExternal(details.url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => {
    if (!event.url.startsWith(url)) event.preventDefault();
  });
  win.loadURL(url);
}

app
  .whenReady()
  .then(async () => {
    if (process.platform !== 'darwin' && app.isPackaged) Menu.setApplicationMenu(null); // macOS copies and pastes with it
    openWindow(await startServer());
  })
  .catch((err) => {
    dialog.showErrorBox('ZPL Printer could not start', err.message);
    app.exit(1);
  });
