// Opens the online demo in a browser, and checks that it prints and answers without a server. Also opens the guides
// and the accuracy page, and checks that their links and images exist.
// Usage: node scripts/smoke-demo.js (after `npm run build:demo` in web/client and `npm run build` in site. It needs
// Playwright)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const FOLDER = path.join(__dirname, '..', 'web', 'client', 'demo', 'dist');
const BASE = '/zpl-printer-emulator/';
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/** Serves the files as GitHub Pages does: below the name of the repository, and nothing else. */
async function serve() {
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = path.join(FOLDER, pathname.slice(BASE.length), pathname.endsWith('/') ? 'index.html' : '');
    if (!pathname.startsWith(BASE) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function check(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const problems = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('pageerror', (err) => problems.push(err.message));
  page.on('response', (res) => res.status() >= 400 && problems.push(`${res.status()} ${res.url()}`));
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));

  const labels = page.getByRole('region', { name: 'Printed labels' }).locator('img');
  const editor = page.getByRole('textbox', { name: 'ZPL', exact: true });
  const waitForLabels = (count) => labels.nth(count - 1).waitFor();
  const send = async (zpl) => {
    await editor.fill(zpl);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };

  await page.goto(origin + BASE);
  await waitForLabels(1);
  assert.equal(await labels.first().evaluate((image) => image.naturalWidth), 812); // 4 inches at 203 dpi
  console.log('Prints a label at the start');

  await send('^XA^FO50,50^A0N,60,60^FDHello^FS^XZ');
  await waitForLabels(2);
  console.log('Prints a label that is sent');

  await send('^XA^FO50,50^A0N,60,60^FDStored^FS^ISR:STORED.GRF,N^XZ^XA^FO0,0^XGR:STORED.GRF^FS^XZ');
  await waitForLabels(3);
  console.log('Stores an image and recalls it');

  await page.getByRole('button', { name: 'Faults' }).click();
  await page.getByRole('checkbox', { name: 'Paper out' }).first().check();
  await page.getByRole('button', { name: 'Send ZPL' }).click();
  await send('~HS');
  const reply = page.locator('pre.reply', { hasText: '<STX>030,1,' }); // the 1 says that paper is out
  await reply.waitFor();
  await send('^XA^FO50,50^A0N,60,60^FDHeld^FS^XZ');
  await page.getByText('1 label waiting').waitFor();
  assert.equal(await labels.count(), 3);
  await page.getByRole('button', { name: 'Clear and print' }).click();
  await waitForLabels(4);
  console.log('Answers ~HS, and holds labels while paper is out');

  await editor.fill('^XA^FO790,50^A0N,60,60^FDCut off^FS^XY^XZ');
  await page.getByRole('region', { name: 'Problems' }).getByText('^XY').waitFor();
  await page.getByRole('region', { name: 'Problems' }).getByText('cut off').waitFor(); // found by drawing it
  await editor.fill('^XA^FO50,50^BY2^BCN,80,N^FDPACK-42^FS^FO110,40^GB20,100,20^FS^XZ');
  await page.getByRole('region', { name: 'Problems' }).getByText('A scanner cannot read it').waitFor();
  console.log('Finds mistakes and reads barcodes');

  await page.getByRole('button', { name: 'Add printer' }).click();
  await page.getByRole('heading', { name: 'Printer 2' }).waitFor();
  await page.getByText('Ready', { exact: true }).waitFor();
  console.log('Adds a printer');

  await page.getByRole('button', { name: 'Designer' }).click();
  await page.getByRole('region', { name: 'Add' }).getByRole('button', { name: 'Circle' }).click();
  const canvas = page.getByRole('application', { name: 'Label' });
  await canvas.locator('canvas').nth(13).waitFor(); // the example has 13 elements
  await page.getByLabel('Diameter').fill('20');
  const zpl = page.getByRole('textbox', { name: 'ZPL of the label' });
  await zpl.getByText('160,').first().waitFor();
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  await page.getByRole('button', { name: 'Labels', exact: true }).click();
  await waitForLabels(1);
  console.log('Designs a label and prints it');

  await page.goto('about:blank');
  await page.goto(
    `${origin}${BASE}#zpl=${Buffer.from('^XA^FO9,9^A0N,60^FD{{who}}^FS^XZ').toString('base64')}&name=Linked`
  );
  await page.getByRole('tab', { name: 'Linked' }).waitFor();
  const [table, names] = [
    page.getByLabel('Table file'),
    'who\nAnn\nA name that is much too long for this label, whatever it is\n',
  ];
  await table.setInputFiles({ name: 'names.csv', mimeType: 'text/csv', buffer: Buffer.from(names) });
  await page.getByRole('button', { name: 'Check all rows' }).click();
  await page.getByText('1 of 2 rows have problems').waitFor();
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await zpl.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('^g');
  await page.getByRole('option', { name: '^GB' }).waitFor();
  console.log('Opens a link, checks the rows of a table and completes commands');

  const licenses = await page.request.get(`${origin}${BASE}licenses/THIRD_PARTY.txt`);
  assert.equal(licenses.status(), 200);
  assert.deepEqual(problems, []);
  assert.ok(requests.some((url) => url.endsWith('.wasm'))); // those of the worker are seen too
  const elsewhere = requests.filter((url) => !/^(data|blob):/.test(url) && !url.startsWith(origin + BASE));
  assert.deepEqual(elsewhere, []);
  console.log('Shows no errors, and asks no other server for anything');
}

/** Opens every page of the sitemap, and checks that all its images and links to other pages of the site exist. */
async function checkPages(browser, origin) {
  const sitemap = fs.readFileSync(path.join(FOLDER, 'sitemap.xml'), 'utf8');
  const addresses = [...sitemap.matchAll(/<loc>[^<]*?\/zpl-printer-emulator\/([^<]+)<\/loc>/g)].map(([, page]) => page);
  assert.ok(addresses.includes('accuracy/') && addresses.length >= 8);

  const page = await browser.newPage();
  const targets = new Set();
  for (const address of addresses) {
    await page.goto(origin + BASE + address);
    assert.equal(await page.locator('h1').count(), 1);
    const found = await page.evaluate(`[
      ...[...document.querySelectorAll('a')].map(({ href }) => href),
      ...[...document.querySelectorAll('img, script')].map(({ src }) => src),
      ...[...document.querySelectorAll('link[rel="stylesheet"], link[rel="icon"]')].map(({ href }) => href),
    ]`);
    for (const url of found) if (url.startsWith(origin)) targets.add(url.split('#')[0]);
  }
  for (const url of targets) assert.equal((await page.request.get(url)).status(), 200, url);
  console.log(`Opens ${addresses.length} pages, whose ${targets.size} links and images exist`);
}

async function main() {
  const server = await serve();
  const browser = await chromium.launch();
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    await check(browser, origin);
    await checkPages(browser, origin);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
