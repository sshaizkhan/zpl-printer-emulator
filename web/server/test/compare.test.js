// The MCP server has a test with the same fixtures, so both interfaces agree
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../config-store');
const { createWebServer } = require('../server');
const { paper, zpl, cases, refused } = require('../../../fixtures/compare.json');

let folder;
let server;
let compare;

before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-compare-'));
  const web = createWebServer({ store: createStore({ file: path.join(folder, 'config.json') }) });
  ({ server } = web);
  const { width, height, density } = paper;
  await web.printers.first.configure({ width: `${width}`, height: `${height}`, density: `${density}`, unit: '1' });
  await web.printers.first.print(zpl);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  compare = async ({ reference, tolerance }) => {
    const address = `http://127.0.0.1:${server.address().port}/api/labels/latest/compare?tolerance=${tolerance}`;
    const response = await fetch(address, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from(reference, 'base64'),
    });
    return { status: response.status, body: await response.json() };
  };
});
after(() => {
  server.close();
  server.closeAllConnections();
  fs.rmSync(folder, { recursive: true, force: true });
});

test('the comparison has the results of the fixtures', async () => {
  for (const each of cases) {
    const { status, body } = await compare(each);
    const { diff, ...result } = body;
    assert.deepEqual([status, result], [200, each.result], each.id);
    assert.equal(diff === null, !result.differentPixels, each.id);
  }
});

test('a wrong reference or tolerance is refused', async () => {
  for (const each of refused) assert.equal((await compare(each)).status, 400, each.id);
});
