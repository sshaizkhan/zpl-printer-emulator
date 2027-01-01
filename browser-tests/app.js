/** What the tests share: each one gets a server with a printer of its own, and a page that shows it. */
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { expect, test: base } = require('@playwright/test');
const { createStore } = require('../web/server/config-store');
const { createWebServer } = require('../web/server/server');

const { CLIENT_FOLDER, COVERAGE } = process.env; // set by coverage.mjs

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Starts a server. webPort: that of a server that was closed. password and labelaryUrl: see createWebServer(). */
async function startServer({ webPort = 0, ...options } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-browser-'));
  const port = await freePort();
  const store = createStore({
    file: path.join(folder, 'config.json'),
    defaults: { path: path.join(folder, 'labels') },
    firstPrinter: { isOn: true, host: '127.0.0.1', port },
  });
  const { server, printers } = createWebServer({ store, client: CLIENT_FOLDER, ...options });
  const sockets = new Set();
  server.on('connection', (socket) => sockets.add(socket));
  await new Promise((resolve) => server.listen(webPort, '127.0.0.1', resolve));
  printers.startAll();
  const [printer] = printers.list;

  const close = async () => {
    for (const each of printers.list) each.stop();
    for (const socket of sockets) socket.destroy(); // closeAllConnections() leaves out WebSockets
    await new Promise((resolve) => server.close(resolve));
    await store.finish();
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  };
  return { url: `http://127.0.0.1:${server.address().port}/`, folder, printers, printer, port, close };
}

async function saveCoverage(page) {
  const { CoverageReport } = await import('monocart-coverage-reports');
  const { default: options } = await import('./coverage-options.mjs');
  await new CoverageReport(options).add(await page.coverage.stopJSCoverage());
}

/** Call this before the page is closed, or reloads itself. The browser then forgets which code has run. */
async function beforeReload(page) {
  if (!COVERAGE) return;
  await saveCoverage(page);
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
}

/**
 * Returns a function that waits until the server has answered all requests of a page. WebKit logs an error for a request
 * that a reload ends, such as the check that follows each change of a label, and a test fails on any error.
 */
function trackRequests(page) {
  const open = new Set();
  page.on('request', (request) => new URL(request.url()).pathname.startsWith('/api/') && open.add(request));
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (request) => open.delete(request));
  return () => expect.poll(() => open.size, { message: 'requests before the reload', intervals: [20] }).toBe(0);
}

const test = base.extend({
  serverOptions: [{}, { option: true }],
  /** { url, folder, printers, printer, port, close }, where printer is the first of the printers. */
  server: async ({ serverOptions }, use) => {
    const server = await startServer(serverOptions);
    await use(server);
    await server.close();
  },
  /** Opens a page, and fails the test when an error happens there that is not in allowed. */
  open: async ({ context, server }, use) => {
    const pages = [];
    const problems = [];
    const open = async (address = '', { allowed = /^$/ } = {}) => {
      const page = await context.newPage();
      pages.push(page);
      const report = (text) => allowed.test(text) || problems.push(text);
      page.on('pageerror', (err) => report(err.stack));
      page.on('console', (message) => message.type() === 'error' && report(message.text()));
      // Browsers differ in when a page may use the clipboard, so this one only remembers what was copied
      await page.addInitScript(() => {
        const copied = [];
        const clipboard = {
          writeText: async (text) => copied.push(text),
          write: async ([item]) => copied.push(await item.getType('image/png')),
        };
        Object.defineProperty(navigator, 'clipboard', { value: clipboard });
        Object.assign(window, { copied });
      });
      const reload = page.reload.bind(page);
      const waitForAnswers = trackRequests(page);
      page.reload = async () => {
        await beforeReload(page);
        await waitForAnswers();
        await reload();
      };
      if (COVERAGE) {
        await page.coverage.startJSCoverage({ resetOnNavigation: false });
        const close = page.close.bind(page);
        page.close = async () => {
          await saveCoverage(page);
          pages.splice(pages.indexOf(page), 1);
          await close();
        };
      }
      await page.goto(server.url + address);
      return page;
    };
    await use(open);
    if (COVERAGE) for (const page of pages) await saveCoverage(page);
    expect(problems).toEqual([]);
  },
  page: async ({ open }, use) => use(await open()),
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const view = (page, name) => page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name });
const notice = (page, text) => page.getByRole('status').getByText(text);

/** The texts that a page copied. */
const copied = (page) => page.evaluate(() => window.copied);

/** Wait for the file that an action saves. Resolves to its name and content. */
async function saved(page, action) {
  const [download] = await Promise.all([page.waitForEvent('download'), action()]);
  return { name: download.suggestedFilename(), content: fs.readFileSync(await download.path()) };
}

const file = (name, text, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(text) });

/** Several files that the user drops on an element. files: [{ name, type, text or bytes }] */
async function dropFiles(locator, files) {
  const dataTransfer = await locator.page().evaluateHandle((list) => {
    const data = new DataTransfer();
    for (const { name, type = '', text, bytes } of list) {
      data.items.add(new File([bytes ? new Uint8Array(bytes) : text], name, { type }));
    }
    return data;
  }, files);
  await locator.dispatchEvent('dragover', { dataTransfer });
  await locator.dispatchEvent('drop', { dataTransfer });
}

module.exports = { beforeReload, button, copied, dropFiles, expect, file, notice, saved, startServer, test, view };
