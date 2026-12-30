// What arrives over TCP in any pieces: posts, downloads, binary images and commands, and how much work it is to read it
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { VirtualPrinter, defaults } = require('..');
const { Prefixes } = require('../prefixes');
const { PrintQueue } = require('../print-queue');

const label = (text) => `^XA^FO10,10^A0N,24^FD${text}^FS^XZ`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PAUSE = 250; // longer than the silence that ends a job

async function startPrinter(t, configs) {
  const render = async (zpl) => Buffer.from(zpl);
  const printer = new VirtualPrinter({ ...defaults, host: '127.0.0.1', port: '0', ...configs }, { render });
  Object.assign(printer, { printed: [], errors: [], types: [] });
  printer.on('label', ({ zpl }) => printer.printed.push(zpl));
  printer.on('render-error', ({ message }) => printer.errors.push(message));
  printer.on('trace', ({ type, result }) => printer.types.push(result ?? type));
  t.after(() => printer.stop());
  assert.equal(await printer.start(), null);
  return printer;
}

/** Sends the parts with pauses. Resolves to the answer when the connection is over, or shortly after the last part. */
async function send(printer, parts, { ends = false } = {}) {
  const sock = net.connect({ port: printer.server.address().port, host: '127.0.0.1', allowHalfOpen: true });
  let answer = '';
  sock.on('data', (data) => (answer += data)).on('error', () => {});
  const isOver = new Promise((resolve) => sock.on('end', resolve));
  await new Promise((resolve) => sock.once('connect', resolve));
  for (const [i, part] of parts.entries()) {
    if (i) await wait(PAUSE);
    sock.write(part);
  }
  if (ends) sock.end();
  await Promise.race([isOver, wait(ends ? 5000 : PAUSE)]);
  sock.destroy();
  return answer;
}

/** The data as a whole, and cut in two at some places. */
const cuts = (data, places) => [[data], ...places.map((at) => [data.slice(0, at), data.slice(at)])];

test('a post is complete with its last byte, however it is cut', async (t) => {
  const body = label('one') + label('two');
  const header = `POST / HTTP/1.1\r\nHost: x\r\nContent-Length: ${body.length}\r\n\r\n`;
  const places = [3, 30, header.length, header.length + label('one').length, header.length + body.length - 2];
  await Promise.all(
    cuts(header + body, places).map(async (parts) => {
      const printer = await startPrinter(t);
      assert.match(await send(printer, parts), /^HTTP\/1.1 200 OK/, `${parts[0].length}`);
      assert.deepEqual([printer.printed, printer.errors], [[label('one'), label('two')], []], `${parts[0].length}`);
    })
  );
});

const post = (body, ...headers) =>
  ['POST / HTTP/1.1', 'Host: x', `Content-Length: ${body.length}`, ...headers, '', body].join('\r\n');

const inChunks = (...parts) => parts.map((part) => `${part.length.toString(16)}\r\n${part}\r\n`).join('');

test('only the label in a post needs room in the queue, even with long headers or chunks', async (t) => {
  const body = label('one');
  const header = 'POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n';
  const chunked = header + inChunks(body.slice(0, 7), body.slice(7)) + '0\r\n\r\n';
  const next = post(label('two') + '~JA') + post('~HI', 'Connection: close');
  for (const request of [post(body), post(body, `X-Reference: ${'A'.repeat(120)}`), chunked]) {
    const printer = await startPrinter(t, { maxPendingBytes: body.length, zplPrinterPaused: true });
    const answer = await send(printer, [request + next]);
    assert.deepEqual(answer.match(/HTTP\/1\.1 \d+/g), ['HTTP/1.1 200', 'HTTP/1.1 507', 'HTTP/1.1 200']);
    assert.match(answer, /"success":false.*"refused":1/);
    assert.match(answer, /ZPL-EMULATOR/);
    const waiting = printer.waitingLabels.map(({ parts }) => parts.join(''));
    assert.deepEqual(waiting, [body]);
  }
});

test('a post tells how many labels are not printed, with those after the one that does not fit', async (t) => {
  const [one, two] = [label('one'), label('two')];
  const slash = '/XA/FO10,10/A0N,24/FDabc/FS/XZ';
  for (const [rest, refused] of [
    [two, 1],
    [two + label('three'), 2],
    [`${two}~HI${label('three')}~JA${label('four')}`, 3],
    [label('x'.repeat(99)) + '^XA^FDa^XZ', 2],
    [`${two}^XA^DFR:A.ZPL^FDa^FS^XZ^XA^PW100^XZ^XA^HH^XZ`, 1], // the others print nothing
    [`${two}${label('three').slice(0, -3)}`, 1], // the last one has no end
    [`${two}^XA^CC//XZ${slash}${slash}`, 3],
    [`${two}^XA^CC//FDa/FS/XZ${slash}`, 2], // a refused label does not change the prefixes
  ]) {
    const printer = await startPrinter(t, { maxPendingBytes: one.length, zplPrinterPaused: true });
    const answer = await send(printer, [post(one + rest) + post('~HI')]);
    assert.deepEqual(answer.match(/HTTP\/1\.1 \d+/g), ['HTTP/1.1 507', 'HTTP/1.1 200'], rest);
    assert.equal(Number(/"refused":(\d+)/.exec(answer)[1]), refused, rest);
    // Nothing else of the rest counts: no command, no file and no other prefixes
    assert.equal(answer.split('ZPL-EMULATOR').length, 2, rest);
    assert.deepEqual([printer.waitingLabels.length, printer.files.length], [1, 0], rest);
  }
});

test('a post with a body in chunks is printed, however it is cut', async (t) => {
  const [one, two] = [label('one'), label('two')];
  const header = 'POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n';
  const data = `${header}${inChunks(one.slice(0, 7), one.slice(7) + two.slice(0, 20), two.slice(20))}0\r\n\r\n`;
  const places = [5, header.length + 1, header.length + 6, header.length + 14, data.length - 3, data.length - 1];
  await Promise.all(
    cuts(data, places).map(async (parts) => {
      const printer = await startPrinter(t);
      assert.match(await send(printer, parts), /^HTTP\/1.1 200 OK/, `${parts[0].length}`);
      assert.deepEqual([printer.printed, printer.errors], [[one, two], []], `${parts[0].length}`);
    })
  );
  const printer = await startPrinter(t);
  assert.match(await send(printer, [`${header}zz\r\n${one}\r\n0\r\n\r\n`]), /^HTTP\/1.1 400 /);
  assert.deepEqual(printer.printed, []);
});

test('a client can post again over the same connection, and is told when it cannot', async (t) => {
  const printer = await startPrinter(t);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const request = (body, headers) =>
    new Promise((resolve, reject) => {
      const { port } = printer.server.address();
      const sent = http.request({ port, host: '127.0.0.1', method: 'POST', agent, headers }, (response) => {
        response.resume().on('end', () => resolve([response.statusCode, response.headers.connection]));
      });
      sent.on('error', reject).end(body);
    });
  for (const text of ['a', 'b', 'c']) assert.deepEqual(await request(label(text)), [200, undefined]);
  assert.deepEqual(await request(label('d'), { Connection: 'close' }), [200, 'close']);
  assert.deepEqual(printer.printed, ['a', 'b', 'c', 'd'].map(label));

  // Also without waiting for the answers
  const answer = await send(printer, [post(label('e')) + post(label('f')) + post(label('g'), 'Connection: close')]);
  assert.equal(answer.split('HTTP/1.1 200 OK').length, 4);
  await printer.printing;
  assert.deepEqual(printer.printed.slice(4), ['e', 'f', 'g'].map(label));
  const single = await startPrinter(t, { keepTcpSocket: false });
  assert.match(await send(single, [post(label('h'))]), /\r\nConnection: close\r\n/);
});

test('what commands in a post reply is part of the answer, so that the next one can follow', async (t) => {
  const printer = await startPrinter(t);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const request = (parts, headers) =>
    new Promise((resolve, reject) => {
      const { port } = printer.server.address();
      const sent = http.request({ port, host: '127.0.0.1', method: 'POST', agent, headers }, (response) => {
        let body = '';
        response.on('data', (data) => (body += data)).on('end', () => resolve([response.statusCode, JSON.parse(body)]));
      });
      sent.on('error', reject);
      if (Array.isArray(parts)) for (const part of parts) sent.write(part); // in chunks
      sent.end(Array.isArray(parts) ? '' : parts);
    });
  const queries = '~HS^XA^HH^XZ! U1 getvar "device.languages"\r\n';
  for (let i = 0; i < 20; i++) {
    const [status, body] = await request(i % 2 ? [label(`${i}`), queries] : label(`${i}`) + queries);
    assert.deepEqual([status, body.success], [200, true]);
    assert.match(body.response, /^\x02030,.*DARKNESS.*zpl/s);
  }
  const [status, { response }] = await request(`${label('last')}~HQES`, { Connection: 'close' });
  assert.deepEqual([status, /PRINTER STATUS/.test(response)], [200, true]);
  await printer.printing;
  assert.equal(printer.printed.length, 21);
});

test('labels that have just arrived when the program ends are printed at the next start', async (t) => {
  for (const configs of [{}, { tcpDelay: 60000 }, { zplPaperOut: true }]) {
    const printer = await startPrinter(t, configs);
    const isReceived = new Promise((resolve) => printer.once('received', resolve));
    const sock = net.connect(printer.server.address().port, '127.0.0.1').on('error', () => {});
    sock.write(`${label('one')}${label('two')}^XA^FDhalf`);
    await isReceived;
    await printer.finish();
    sock.destroy();
    const waiting = printer.waitingLabels.map(({ parts }) => parts.join(''));
    assert.deepEqual([...printer.printed, ...waiting], [label('one'), label('two')], JSON.stringify(configs));
    assert.deepEqual(printer.errors, []);
  }
});

test('other events have their turn while many labels are printed', async (t) => {
  const printer = await startPrinter(t);
  let turns = 0;
  const count = () => {
    turns++;
    if (printer.printed.length < 100) setImmediate(count);
  };
  setImmediate(count);
  await printer.receive(label('x').repeat(100));
  assert.ok(turns > 50, `${turns}`);
});

test('a post that ends too early is an error, and prints nothing', async (t) => {
  const printer = await startPrinter(t);
  const answer = await send(printer, [`POST / HTTP/1.1\r\nContent-Length: 999\r\n\r\n${label('one')}`], { ends: true });
  assert.match(answer, /^HTTP\/1.1 400 .*"success":false/s);
  assert.deepEqual(printer.printed, []);
});

test('a download is stored whole, however it is cut, or not at all', async (t) => {
  const graphic = `~DGE:LOGO.GRF,40,2,${'0F'.repeat(8)}gF,:!${'A5'.repeat(16)}`;
  const names = ['E:LOGO.GRF'];
  await Promise.all(
    cuts(`${graphic}\r\n`, [2, 9, 20, 30, 40, graphic.length - 1]).map(async (parts) => {
      const printer = await startPrinter(t);
      await send(printer, parts);
      assert.deepEqual(
        printer.files.map(({ name }) => name),
        names,
        `${parts[0].length}`
      );
      assert.equal(printer.storage.files.get('E:LOGO.GRF').zpl, graphic, `${parts[0].length}`);
    })
  );
  const printer = await startPrinter(t);
  await printer.receive(graphic);
  await printer.receive(graphic.slice(0, 30).replace('LOGO', 'HALF'));
  assert.deepEqual(
    printer.files.map(({ name }) => name),
    names
  );
  assert.deepEqual(printer.errors, ['E:HALF.GRF is not stored. Its data ends too early']);
});

test('binary images are read as bytes, also when they contain commands', async (t) => {
  const bytes = Buffer.from('ff7e4a41007f5e585a80c3a90d0a00ff', 'hex'); // has ~JA and ^XZ
  const image = Buffer.concat([Buffer.from('^XA^FO9,9^GFB,16,16,2,'), bytes, Buffer.from('^FS^FO9,9^FDé^FS^XZ')]);
  const stored = Buffer.concat([Buffer.from('~DYE:B,B,G,16,2,'), bytes, Buffer.from('~HS')]);
  const expected = [`^XA^FO9,9^GFA,16,16,2,${bytes.toString('hex').toUpperCase()}^FS^FO9,9^FDé^FS^XZ`];
  await Promise.all(
    cuts(Buffer.concat([image, stored]), [12, 25, 28, 32, image.length + 18, image.length + 22]).map(async (parts) => {
      const printer = await startPrinter(t);
      const answer = await send(printer, parts);
      assert.deepEqual([printer.printed, printer.errors], [expected, []], `${parts[0].length}`);
      assert.match(printer.storage.files.get('E:B.GRF').zpl, new RegExp(`${bytes.toString('hex')}$`, 'i'));
      assert.match(answer, /^\x02030/);
    })
  );
  const printer = await startPrinter(t);
  await printer.receive(image);
  assert.deepEqual(printer.printed, expected);
});

test('a label between STX and ETX is printed, however it is cut', async (t) => {
  const data = `\x02^FO9,9^FDone^FS\x03\x02^FO9,9^FDtwo^FS\x03`;
  await Promise.all(
    cuts(data, [1, 9, 18, 19, 20]).map(async (parts) => {
      const printer = await startPrinter(t);
      await send(printer, parts);
      assert.deepEqual(printer.printed, ['^XA^FO9,9^FDone^FS^XZ', '^XA^FO9,9^FDtwo^FS^XZ'], `${parts[0].length}`);
    })
  );
});

test('Set-Get-Do commands can be cut anywhere', async (t) => {
  const data = '! U1 setvar "media.printmode" "P"\r\n! U1 getvar "media.printmode"\r\n';
  await Promise.all(
    cuts(data, [1, 3, 9, 14, 29, 31, 33, 35, 53, 63]).map(async (parts) => {
      const printer = await startPrinter(t);
      assert.equal(await send(printer, parts), '"peel off"', `${parts[0].length}`);
    })
  );
});

test('a client that has finished sending still gets its replies, and then the end of the connection', async (t) => {
  for (const configs of [{}, { tcpDelay: 300 }, { keepTcpSocket: true }]) {
    const printer = await startPrinter(t, configs);
    const start = performance.now();
    const answer = await send(printer, [`${label('one')}~HS`], { ends: true });
    assert.match(answer, /^\x02030[^]*\x03\r\n$/, JSON.stringify(configs));
    assert.equal(printer.printed.length, 1);
    assert.ok(performance.now() - start < 2500); // and not after some time without data
    assert.deepEqual([printer.types.includes('sending'), printer.types.includes('not connected')], [true, false]);
    for (const end = Date.now() + 2000; printer.tcp.intake.connections.size && Date.now() < end;) await wait(10);
    assert.equal(printer.tcp.intake.connections.size, 0);
  }
  const printer = await startPrinter(t);
  await send(printer, [], { ends: true });
  await send(printer, ['^XA^FDhalf'], { ends: true });
  assert.deepEqual(printer.errors, ['A label without ^XZ at its end is not printed']);
});

test('twice as many labels are twice as much work, also when they recall a format', async (t) => {
  let characters = 0;
  const { readUntilChange } = Prefixes.prototype;
  t.mock.method(Prefixes.prototype, 'readUntilChange', function (text) {
    characters += text.length;
    return readUntilChange.call(this, text);
  });
  const workFor = async (zpl) => {
    const printer = await startPrinter(t);
    await printer.receive('^XA^DFR:F^FS^FO9,9^FN1^FS^XZ');
    characters = 0;
    await send(printer, [zpl], { ends: true });
    await printer.printing;
    assert.equal(printer.printed.length, zpl.split('^XZ').length - 1);
    return characters / zpl.length;
  };
  // Data can arrive in more than one job, but each part of it is only read a few times
  for (const one of [label('one'), '^XA^XFR:F^FS^FN1^FDone^FS^XZ']) assert.ok((await workFor(one.repeat(400))) < 5);
});

test('the number of waiting copies is kept, and not counted again', () => {
  const queue = new PrintQueue();
  const jobs = [3, 2].map((copies) => ({ copies, printed: 0, bytes: 10, parts: [''], media: {} }));
  jobs.forEach((job) => queue.add(job));
  assert.equal(queue.copies, 5);
  assert.equal(Object.getOwnPropertyDescriptor(PrintQueue.prototype, 'copies'), undefined);
});
