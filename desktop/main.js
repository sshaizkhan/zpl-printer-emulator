/** The desktop app: runs the web server on this computer and shows the web interface in a window. */
const { randomBytes } = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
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
let url; // of the page
let store; // of the settings, see config-store.js

app.on('second-instance', () => {
  if (win?.isMinimized()) win.restore();
  win?.focus();
});
app.on('window-all-closed', () => {
  if (win) app.quit(); // not after the hidden window that reads the old settings
});

// Finish what the page has asked for last, such as the settings after an example, and what is still being saved
let isFinished = false;
app.on('will-quit', async (event) => {
  if (!store || isFinished) return;
  event.preventDefault();
  // The answer to this comes after the requests that the page has sent before
  await session.defaultSession.fetch(`${url}api/health`, { signal: AbortSignal.timeout(1000) }).catch(() => {});
  await store.finish();
  isFinished = true;
  app.quit();
});

ipcMain.handle('choose-folder', async () => {
  const { filePaths } = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return filePaths[0]; // undefined when the user cancels
});

/** Run code in a page that nobody sees, to use the localStorage of its address. */
async function runHidden(url, code) {
  const page = new BrowserWindow({ show: false });
  try {
    await page.loadURL(url);
    return await page.webContents.executeJavaScript(code);
  } finally {
    page.destroy();
  }
}

/** Resolves to the printers of an older version, or to an empty list. They also stay where they are. */
async function readOldSettings(defaults) {
  try {
    // Every file has the same localStorage
    const file = pathToFileURL(path.join(__dirname, 'old-settings.html')).href;
    return parseOldSettings(await runHidden(file, '({ ...localStorage })'), defaults);
  } catch (err) {
    console.error('Failed to read the old settings:', err.message);
    return [];
  }
}

const addressOf = (port) => `http://127.0.0.1:${port}/`;

/** Take what the page has kept, such as designs, along to another port. */
async function moveStorage(from, to) {
  const { protocol } = session.defaultSession;
  // Empty pages, because another program has the old port now
  protocol.handle('http', () => new Response('', { headers: { 'Content-Type': 'text/html' } }));
  try {
    const items = await runHidden(addressOf(from), '({ ...localStorage })');
    await runHidden(
      addressOf(to),
      `localStorage.clear(); Object.assign(localStorage, ${JSON.stringify(items)}); undefined`
    );
    session.defaultSession.flushStorageData();
  } finally {
    protocol.unhandle('http');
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

// The port stays the same if it is free, because the browser keeps designs and settings of the page by address
async function listenOnSavedPort(server, file) {
  const saved = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0;
  const port = await listen(server, saved || 0).catch(() => listen(server, 0));
  if (port === saved) return port;
  try {
    if (saved) await moveStorage(saved, port);
    fs.writeFileSync(file, String(port));
  } catch (err) {
    console.error('Failed to take the designs along to another port:', err.message); // the next start tries it again
  }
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
  url = addressOf(port);
  const urls = [`${url}*`, `${url.replace('http', 'ws')}*`];
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls }, ({ requestHeaders }, send) =>
    send({ requestHeaders: { ...requestHeaders, 'X-App-Key': key } })
  );
  printers.startAll();
}

function openWindow() {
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
    await startServer();
    openWindow();
  })
  .catch((err) => {
    dialog.showErrorBox('ZPL Printer could not start', err.message);
    app.exit(1);
  });
