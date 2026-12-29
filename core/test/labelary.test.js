// Labels that a Labelary server renders, and what happens when it does not
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const net = require('node:net');
const { PNG } = require('pngjs');
const { VirtualPrinter, defaults, render } = require('..');

const ZPL = '^XA^FO20,20^A0N,30^FDx^FS^XZ';
const IMAGE = PNG.sync.write(new PNG({ width: 2, height: 2 }));

/** The address of a server that answers with answer(req, res). */
async function serve(t, answer) {
  const server = http.createServer(answer).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('a service that stays silent costs one label, and the next one is tried', async (t) => {
  const { timeout } = AbortSignal;
  const limits = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    limits.push(ms);
    return timeout.call(AbortSignal, limits.length < 3 ? 200 : ms); // a slow computer needs time for the last one
  });
  let count = 0;
  const labelaryUrl = await serve(t, (req, res) => {
    count++;
    if (count === 2) res.write(IMAGE.subarray(0, 9)); // it stops in the middle
    if (count === 3) res.end(IMAGE);
  });
  const printer = new VirtualPrinter({ ...defaults }, { labelaryUrl });
  const errors = [];
  const labels = [];
  printer.on('render-error', ({ message }) => errors.push(message));
  printer.on('label', (label) => labels.push(label));
  await printer.receive([1, 2, 3].map((n) => ZPL.replace('x', n)).join(''));
  assert.deepEqual(errors, Array(2).fill('Labelary has not answered within 10 seconds'));
  assert.deepEqual([labels.length, limits], [1, [10000, 10000, 10000]]);
});

test('the error has the cause', async (t) => {
  const labelaryUrl = await serve(t, (req) => req.socket.destroy());
  await assert.rejects(render(ZPL, defaults, { labelaryUrl }), /^Error: Labelary cannot be reached: .*(closed|RESET)/);
  const closed = net.createServer().listen(0, '127.0.0.1');
  await once(closed, 'listening');
  const { port } = closed.address();
  await new Promise((resolve) => closed.close(resolve));
  await assert.rejects(
    render(ZPL, defaults, { labelaryUrl: `http://127.0.0.1:${port}` }),
    /^Error: Labelary cannot be reached: .*ECONNREFUSED/
  );
});

test('an answer that is no image is an error', async (t) => {
  let type;
  let body;
  const labelaryUrl = await serve(t, (req, res) => {
    if (type) res.setHeader('Content-Type', type);
    res.end(body);
  });
  for ([type, body] of [
    ['text/html', '<html>Please log in</html>'],
    ['image/png', ''],
    [undefined, 'hello'],
  ]) {
    for (const format of ['png', 'pdf']) {
      await assert.rejects(render(ZPL, defaults, { labelaryUrl, format }), {
        message: `Labelary has answered with ${type ?? 'something else'} that is no ${format.toUpperCase()}`,
      });
    }
  }
  body = '%PDF-1.4 ...';
  assert.equal(String(await render(ZPL, defaults, { labelaryUrl, format: 'pdf' })), body);
  await assert.rejects(render(ZPL, defaults, { labelaryUrl }), /is no PNG/);
});
