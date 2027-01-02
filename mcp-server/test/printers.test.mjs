/** Uses virtual printers as a client does: through the built server, and over TCP as an application would print. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ask, withServer } from './client.mjs';

const BUILT = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const NO_NETWORK = fileURLToPath(new URL('no-network.cjs', import.meta.url)).replaceAll('\\', '/');
const PRINTERS = { ZPL_MCP_PRINTERS: 'true' };
const PORTS = { ...PRINTERS, ZPL_MCP_PRINTER_PORTS: 'true' };
const DEADLINE = { timeout: 60000 };
const MAX_DEFINITIONS = 9000; // characters of the tools for printers. The others have a limit of their own
const MAX_TEXT = 1000;

const label = (text) => `^XA^FO40,40^A0N,40,40^FD${text}^FS^XZ`;
const SSCC = '00340123450000010016';
const OTHER = '00340123450000010023';
const pallet = (data) => `^XA^FO40,40^A0N,40,40^FDPALLET^FS^FO40,120^BY3^BCN,200,N^FD${data}^FS^XZ`;
const EXPECTED = [{ type: 'code128', data: SSCC }];

const withPrinters = (use, env = PRINTERS) =>
  withServer({ args: [BUILT], env }, async (client) => {
    await client.listTools(); // the client compares results with their schemas from now on
    const call = async (name, args) => {
      const answer = await ask(client, name, args);
      assert.ok(answer.text.length <= MAX_TEXT, `${name} answers with ${answer.text.length} characters`);
      return answer.result;
    };
    await use(call, client);
  });

/** Sends data as an application does. Resolves to what it gets back until something has come, or for ms. */
async function sendTcp({ host, port }, data, { ms = 0 } = {}) {
  const socket = net.connect(port, host);
  await once(socket, 'connect');
  socket.write(data);
  let reply = '';
  if (ms) {
    const timer = setTimeout(() => socket.destroy(), ms);
    socket.on('data', (chunk) => {
      reply += chunk;
      socket.end();
    });
    await once(socket, 'close');
    clearTimeout(timer);
  } else {
    socket.end();
    await once(socket.resume(), 'close');
  }
  return reply;
}

describe('the tools for printers', DEADLINE, () => {
  test('are only there when they are turned on, and stay small', async () => {
    const namesWith = async (env) => {
      let tools;
      await withServer({ args: [BUILT], env }, async (client) => ({ tools } = await client.listTools()));
      return tools;
    };
    const usual = (await namesWith({})).map(({ name }) => name);
    assert.ok(!usual.includes('create_printer'));
    const all = await namesWith(PRINTERS);
    const added = all.filter(({ name }) => !usual.includes(name));
    assert.deepEqual(
      added.map(({ name }) => name),
      [
        'create_printer',
        'get_printer_status',
        'send_zpl',
        'list_print_jobs',
        'wait_for_label',
        'set_printer_fault',
        'clear_printer_fault',
        'assert_print_job',
        'list_printer_events',
        'start_recording',
        'stop_recording',
        'replay_recording',
        'delete_printer',
      ]
    );
    const sent = added.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema }));
    const { length } = JSON.stringify(sent);
    assert.ok(length <= MAX_DEFINITIONS, `They have ${length} characters`);
    for (const { name, annotations } of added) {
      const reads = /^(?:get|list|wait|assert|replay)_/.test(name);
      assert.equal(annotations.readOnlyHint, reads, name);
    }
  });

  test('need a valid configuration', async () => {
    for (const env of [{ ZPL_MCP_PRINTERS: 'yes' }, { ZPL_MCP_PRINTER_PORTS: 'true' }]) {
      await assert.rejects(withServer({ args: [BUILT], env }, () => {}));
    }
  });
});

describe('sessions', { ...DEADLINE, concurrency: 2 }, () => {
  test('two printers share nothing, with each other or with the other tools, and need no network', async () => {
    const env = { ...PRINTERS, NODE_OPTIONS: `--require "${NO_NETWORK}"` };
    const errors = await withPrinters(async (call) => {
      const store = (text) => `^XA^DFE:A.ZPL^FS^FO40,40^A0N,40^FD${text}^FS^XZ`;
      const recall = '^XA^XFE:A.ZPL^FS^XZ';
      const ids = await Promise.all([1, 2].map(async () => (await call('create_printer', {})).printerId));
      assert.notEqual(...ids);
      const answers = [];
      for (const [i, printerId] of ids.entries()) {
        await call('send_zpl', { printerId, zpl: store(`Format ${i}`) });
        answers.push(await call('send_zpl', { printerId, zpl: recall }));
      }
      for (const [i, printerId] of ids.entries()) {
        const { job, state, cursor } = answers[i];
        assert.deepEqual([job, state, cursor], [2, 'printed', 0]); // the same numbers
        const found = await call('wait_for_label', { printerId, after: 0, job });
        assert.deepEqual(found.label.texts, [`Format ${i}`]);
        assert.equal((await call('get_printer_status', { printerId })).cursor, 1);
      }
      const { findings } = await call('validate_label', { zpl: recall });
      assert.match(findings[0].message, /is not stored/);
    }, env);
    assert.equal(errors, '');
  });

  test('a job tells its replies, and whether it was printed, held or refused', () =>
    withPrinters(async (call) => {
      const { printerId, endpoint } = await call('create_printer', { rollLabels: 2 });
      assert.equal(endpoint, null);
      const send = (zpl) => call('send_zpl', { printerId, zpl });
      const status = await send('~HS');
      assert.deepEqual([status.state, status.reply.split('\r\n').length], ['nothing_to_print', 4]);
      const held = await send(label('x').replace('^XZ', '^PQ3^XZ'));
      assert.deepEqual([held.state, held.copies, held.printed, held.waiting], ['held', 3, 2, 1]);
      assert.deepEqual(held.waitedFor, ['roll_empty']);
      const loaded = await call('clear_printer_fault', { printerId, fault: 'paper_out' });
      assert.deepEqual([loaded.heldBy, loaded.cursor], [[], 2]);
      assert.equal((await call('wait_for_label', { printerId, after: 2 })).label.copy, 3);

      await call('set_printer_fault', { printerId, fault: 'paused' });
      assert.equal((await send(label('y').replace('^XZ', '^PQ1000^XZ'))).state, 'held');
      const refused = await send(label('z'));
      assert.deepEqual([refused.state, refused.refused, refused.copies], ['failed', 1, 0]);
      assert.match(refused.problems[0], /the printer is full/);
      await send('~JA');
      const { jobs, more } = await call('list_print_jobs', { printerId });
      assert.deepEqual(
        jobs.map(({ job, state, cancelled, reply }) => [job, state, cancelled, reply]),
        [
          [1, 'nothing_to_print', 0, 'returned'],
          [2, 'printed', 0, null],
          [3, 'cancelled', 1000, null],
          [4, 'failed', 0, null],
          [5, 'nothing_to_print', 0, null],
        ]
      );
      assert.equal(more, false);
      const page = await call('list_print_jobs', { printerId, afterJob: 1, limit: 2 });
      assert.deepEqual([page.jobs.map(({ job }) => job), page.more], [[2, 3], true]);
    }));

  test('a label that is too large, or cannot be drawn, is a problem of its job', () =>
    withPrinters(
      async (call) => {
        const { printerId } = await call('create_printer', {});
        const large = await call('send_zpl', { printerId, zpl: label('x') });
        assert.deepEqual([large.state, large.failed], ['failed', 1]);
        assert.match(large.problems[0], /at most 500000 are allowed/);
        await assert.rejects(call('create_printer', { paper: { width: 99 } }), /invalid_arguments: paper: width/);
        const small = await call('create_printer', { paper: { width: 2, height: 1 } });
        assert.equal((await call('send_zpl', { ...pickId(small), zpl: label('x') })).state, 'printed');
      },
      { ...PRINTERS, ZPL_MCP_MAX_PIXELS: '500000' }
    ));

  test('a wait ends with its label, its time or its cancellation, and never with an old label', () =>
    withPrinters(async (call, client) => {
      const { printerId } = await call('create_printer', {});
      await call('send_zpl', { printerId, zpl: label('old') });
      const waiting = call('wait_for_label', { printerId, after: 1, waitMs: 20000, image: true });
      const controller = new AbortController();
      const args = { printerId, after: 2, waitMs: 50000 };
      const cancelled = client.callTool({ name: 'wait_for_label', arguments: args }, { signal: controller.signal });
      const late = await call('wait_for_label', { printerId, after: 1, waitMs: 50 }).catch((err) => err);
      assert.deepEqual([late.status, late.label, late.cursor], ['timeout', null, 1]);
      await call('send_zpl', { printerId, zpl: label('new') });
      const found = await waiting;
      assert.deepEqual([found.status, found.cursor, found.label.texts], ['printed', 2, ['new']]);
      // The one with a later cursor was wrong at that time
      assert.match((await cancelled).content[0].text, /last cursor of this printer is 1/);
      const next = client.callTool({ name: 'wait_for_label', arguments: args }, { signal: controller.signal });
      setTimeout(() => controller.abort(), 100);
      await assert.rejects(next);
      assert.equal((await call('get_printer_status', { printerId })).cursor, 2); // the printer is still there
    }));

  test('the limits of printers, and IDs that do not count', () =>
    withPrinters(
      async (call) => {
        const { printerId } = await call('create_printer', {});
        await assert.rejects(call('create_printer', {}), /limit_exceeded: .* 2 printers, and at most 1/);
        await assert.rejects(call('create_printer', { port: true }), /invalid_arguments: port: .*opens no ports/);
        await assert.rejects(call('create_printer', { path: '/tmp' }), /invalid_arguments: .*nrecognized/);
        const wait = call('wait_for_label', { printerId, after: 0, waitMs: 50000 });
        const ended = assert.rejects(wait, /not_found: The printer was deleted meanwhile/);
        await call('delete_printer', { printerId });
        await ended;
        await assert.rejects(call('get_printer_status', { printerId }), /not_found: This printer was deleted/);
        await assert.rejects(call('send_zpl', { printerId: 'x', zpl: '~HS' }), /not_found: This server has no/);

        const other = pickId(await call('create_printer', {}));
        await withPrinters((foreign) =>
          assert.rejects(foreign('get_printer_status', other), /not_found: This server has no printer/)
        );
        await new Promise((resolve) => setTimeout(resolve, 2500));
        await assert.rejects(call('get_printer_status', other), /not_found: This printer has expired/);
        await call('create_printer', {});
      },
      { ...PRINTERS, ZPL_MCP_MAX_PRINTERS: '1', ZPL_MCP_PRINTER_IDLE_MS: '1500' }
    ));

  test('a printer that takes too long is removed, and the others stay', () =>
    withPrinters(
      async (call) => {
        const [slow, other] = [await call('create_printer', {}), await call('create_printer', {})].map(pickId);
        const recall = `^XA${'^XFR:A^FS'.repeat(90)}^XZ`.repeat(6);
        const zpl = `^XA^DFR:A^FS${'^FO1,1^FDx^FS'.repeat(1000)}^XZ${recall}`;
        await assert.rejects(call('send_zpl', { ...slow, zpl }), /timeout: The printer has not answered within 4000/);
        await assert.rejects(call('get_printer_status', slow), /not_found: .*did not answer in time/);
        assert.equal((await call('send_zpl', { ...other, zpl: label('x') })).state, 'printed');
      },
      { ...PRINTERS, ZPL_MCP_TIMEOUT_MS: '4000' }
    ));
});

test('printers that need too much memory are all removed', DEADLINE, () =>
  withPrinters(
    async (call) => {
      const created = await call('create_printer', {}).catch(({ message }) => message);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (typeof created === 'string') assert.match(created, /limit_exceeded: The printers needed more than 1000000/);
      else await assert.rejects(call('get_printer_status', pickId(created)), /not_found: .* more than 1000000 bytes/);
    },
    { ...PRINTERS, ZPL_MCP_MAX_MEMORY_BYTES: '1000000' }
  )
);

test('a printer that somebody waits for does not keep the server when its input ends', DEADLINE, async () => {
  const server = spawn(process.execPath, [BUILT], { env: { ...process.env, ...PORTS } });
  const closed = once(server, 'close');
  const send = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const use = async (id, name, args) => {
    send({ id, method: 'tools/call', params: { name, arguments: args } });
    const [line] = await once(server.stdout, 'data');
    return JSON.parse(line).result.structuredContent;
  };
  const clientInfo = { name: 'test', version: '1.0.0' };
  const params = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo };
  send({ id: 1, method: 'initialize', params });
  await once(server.stdout, 'data');
  const { printerId } = await use(2, 'create_printer', { port: true });
  send({
    id: 3,
    method: 'tools/call',
    params: { name: 'wait_for_label', arguments: { printerId, after: 0, waitMs: 50000 } },
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  server.stdin.end();
  const timer = setTimeout(() => server.kill('SIGKILL'), 10000);
  const [code] = await closed;
  clearTimeout(timer);
  assert.equal(code, 0);
});

const pickId = ({ printerId }) => ({ printerId });

describe('ports', { ...DEADLINE, concurrency: 2 }, () => {
  const isOpen = async ({ host, port }) => {
    const socket = net.connect(port, host);
    const open = await Promise.race([
      once(socket, 'connect').then(() => true),
      new Promise((resolve) => socket.once('error', () => resolve(false))),
    ]).catch(() => false);
    socket.destroy();
    return open;
  };

  test('only listen on this computer, and are free when the printer or the server is gone', async () => {
    let left;
    await withPrinters(async (call) => {
      const { printerId, endpoint } = await call('create_printer', { port: true });
      assert.equal(endpoint.host, '127.0.0.1');
      assert.match(await sendTcp(endpoint, '~HS', { ms: 5000 }), /\x02/);
      await call('delete_printer', { printerId });
      assert.equal(await isOpen(endpoint), false);
      left = (await call('create_printer', { port: true })).endpoint;
      assert.equal(await isOpen(left), true);
    }, PORTS);
    assert.equal(await isOpen(left), false);
  });

  test('a job over TCP is listed with its reply, and events tell why one is missing', () =>
    withPrinters(async (call) => {
      const { printerId, endpoint } = await call('create_printer', { port: true });
      await sendTcp(endpoint, '~HS', { ms: 5000 });
      await call('set_printer_fault', { printerId, fault: 'no_reply' });
      assert.equal(await sendTcp(endpoint, '~HS', { ms: 500 }), '');
      await call('send_zpl', { printerId, zpl: '~HS' });
      const { jobs } = await call('list_print_jobs', { printerId });
      assert.deepEqual(
        jobs.map(({ source, reply }) => [source, reply]),
        [
          ['tcp', 'sent'],
          ['tcp', 'suppressed'],
          ['send_zpl', 'returned'],
        ]
      );
      const { events } = await call('list_printer_events', { printerId, job: 2 });
      const reply = events.find(({ type }) => type === 'reply');
      assert.deepEqual([reply.result, reply.connection], ['suppressed', 2]);
      assert.ok(events.some(({ type, changes }) => type === 'settings' && changes.tcpNoReply === true));
    }, PORTS));
});

/** An application that prints a pallet label: in the process of the server, or over TCP. */
const ROUTES = [
  ['send_zpl', {}, (call, { printerId }, zpl) => call('send_zpl', { printerId, zpl })],
  ['TCP', { port: true }, (call, { endpoint }, zpl) => sendTcp(endpoint, zpl)],
];

describe('recovery', { ...DEADLINE, concurrency: 2 }, () => {
  for (const [route, options, print] of ROUTES) {
    test(`a label that waits for paper comes out once, and a retry is found (${route})`, () =>
      withPrinters(async (call) => {
        const printer = await call('create_printer', options);
        const { printerId } = printer;
        const check = (args) => call('assert_print_job', { printerId, expected: EXPECTED, waitMs: 700, ...args });
        await print(call, printer, pallet(SSCC)); // before the cursor, so it does not count
        assert.equal((await call('wait_for_label', { printerId, after: 0 })).status, 'printed');

        const { cursor } = await call('set_printer_fault', { printerId, fault: 'paper_out' });
        assert.equal(cursor, 1);
        await print(call, printer, pallet(SSCC));
        const held = await check({ after: cursor, count: 0 });
        assert.deepEqual([held.verdict, held.submitted, held.waiting], ['passed', 1, 1]);
        assert.deepEqual(held.heldBy, ['paper_out']);
        const early = await check({ after: cursor });
        assert.deepEqual([early.verdict, early.reasons], ['failed', ['too_few', 'still_waiting']]);

        await call('clear_printer_fault', { printerId, fault: 'paper_out' });
        const once_ = await check({ after: cursor });
        assert.deepEqual([once_.verdict, once_.submitted, once_.emitted], ['passed', 1, 1]);
        assert.deepEqual(once_.labels[0].barcodes, EXPECTED);

        // The same again, but the application does not wait and sends it twice
        await call('set_printer_fault', { printerId, fault: 'paper_out' });
        for (let i = 0; i < 2; i++) await print(call, printer, pallet(SSCC));
        await call('clear_printer_fault', { printerId, fault: 'paper_out' });
        const twice = await check({ after: once_.cursor });
        assert.deepEqual(
          [twice.verdict, twice.reasons, twice.submitted, twice.emitted],
          ['failed', ['too_many'], 2, 2]
        );
        const { jobs } = await call('list_print_jobs', { printerId });
        assert.deepEqual(
          jobs.map(({ state, waitedFor }) => [state, waitedFor]),
          [[], ['paper_out'], ['paper_out'], ['paper_out']].map((waitedFor) => ['printed', waitedFor])
        );
        const { events } = await call('list_printer_events', { printerId, job: 2 });
        const sequence = events
          .filter(({ type }) => ['queued', 'status', 'printed'].includes(type))
          .map(({ type, heldBy, waiting }) => (type === 'status' ? `${waiting} held by ${heldBy}` : type));
        assert.deepEqual(sequence.slice(0, 5), [
          '0 held by paper_out',
          'queued',
          '1 held by paper_out',
          '0 held by ',
          'printed',
        ]);
      }, PORTS));
  }

  test('clearing one fault leaves the others', () =>
    withPrinters(async (call) => {
      const { printerId } = await call('create_printer', {});
      for (const fault of ['paper_out', 'head_open', 'paused']) await call('set_printer_fault', { printerId, fault });
      const { cursor } = await call('send_zpl', { printerId, zpl: pallet(SSCC) });
      const clear = async (fault) => (await call('clear_printer_fault', { printerId, fault })).heldBy;
      assert.deepEqual((await clear('paper_out')).sort(), ['head_open', 'paused']);
      const { reply } = await call('send_zpl', { printerId, zpl: '~HQES' });
      assert.match(reply, /ERRORS: +1 00000000 00010004/); // paused and head open, but no media out
      const check = (count) => call('assert_print_job', { printerId, after: cursor, count, waitMs: 100 });
      assert.equal((await check(0)).verdict, 'passed');
      assert.deepEqual(await clear('head_open'), ['paused']);
      assert.equal((await check(0)).verdict, 'passed');
      assert.deepEqual(await clear('paused'), []);
      assert.equal((await call('wait_for_label', { printerId, after: cursor })).status, 'printed');
      assert.equal((await check(1)).verdict, 'passed');
      await assert.rejects(call('set_printer_fault', { printerId, fault: 'on_fire' }), /invalid_arguments: fault/);
    }));

  test('another label, a label without a barcode and one on another printer do not pass', () =>
    withPrinters(async (call) => {
      const [one, other] = [await call('create_printer', {}), await call('create_printer', {})].map(pickId);
      const check = (args) =>
        call('assert_print_job', { ...one, expected: EXPECTED, waitMs: 0, after: 0, ...args }).then(
          ({ verdict, reasons }) => [verdict, ...reasons]
        );
      await call('send_zpl', { ...other, zpl: pallet(SSCC) });
      assert.deepEqual(await check({}), ['failed', 'too_few']);
      await call('send_zpl', { ...one, zpl: pallet(OTHER) });
      assert.deepEqual(await check({}), ['failed', 'wrong_data']);
      await call('send_zpl', { ...one, zpl: label(SSCC) }); // only as a text
      assert.deepEqual(await check({ after: 1 }), ['failed', 'wrong_data']);
      await call('send_zpl', { ...one, zpl: '^XA^FO40,40^BY2^BMN,B,80,N^FD123456^FS^XZ' });
      const msi = { after: 2, expected: [{ type: 'msi', data: '123456' }] };
      assert.deepEqual(await check(msi), ['unknown', 'unsupported_barcode']);
    }));
});

describe('recordings', { ...DEADLINE, concurrency: 2 }, () => {
  test('are replayed without the printer, and a changed reply is the first difference', () =>
    withPrinters(async (call) => {
      const printer = pickId(await call('create_printer', {}));
      await call('send_zpl', { ...printer, zpl: '^XA^DFE:A.ZPL^FS^FO40,40^A0N,40^FDsecret^FS^XZ' });
      await call('start_recording', { ...printer, replayable: true });
      await assert.rejects(call('start_recording', printer), /recorded already/);
      await call('send_zpl', { ...printer, zpl: '~HS' });
      await call('send_zpl', { ...printer, zpl: '^XA^XFE:A.ZPL^FS^XZ' });
      const before = await call('get_printer_status', printer);
      assert.equal(before.recording, 'replayable');
      const stopped = await call('stop_recording', { ...printer, returnRecording: true });
      const { recordingId, recording, replayProblem, endedBy, jobs } = stopped;
      assert.deepEqual([replayProblem, endedBy, jobs], [null, 'stop', { send_zpl: 2, tcp: 0 }]);
      const same = await call('replay_recording', { ...printer, recordingId });
      assert.deepEqual([same.match, same.difference], [true, null]);
      assert.ok(same.compared >= 2);

      const reply = recording.events.find(({ type }) => type === 'reply');
      const text = Buffer.from(reply.data, 'base64').toString();
      reply.data = Buffer.from(text.replace('030', '031')).toString('base64');
      const { match, difference } = await call('replay_recording', { recording });
      assert.equal(match, false);
      assert.deepEqual([difference.event, difference.job, difference.type], [reply.n, 2, 'reply']);
      assert.notEqual(difference.expected.reply, difference.actual.reply);

      assert.deepEqual(await call('get_printer_status', printer), { ...before, recording: 'off' });
      for (const [args, message] of [
        [{ ...printer, recordingId: 'x' }, /not_found: This printer has no such recording/],
        [{ recordingId }, /invalid_arguments: needs either/],
        [{ recording: { format: 'x' } }, /invalid_arguments: recording: This is not a recording/],
        [{ recording: { ...recording, duration: 600001 } }, /invalid_arguments: recording: It is longer than 600000/],
      ]) {
        await assert.rejects(call('replay_recording', args), message);
      }
      const other = pickId(await call('create_printer', {}));
      await assert.rejects(call('replay_recording', { ...other, recordingId }), /not_found/);
      await call('delete_printer', printer);
      await assert.rejects(call('replay_recording', { ...printer, recordingId }), /not_found/);
    }));

  test('without labels are the default. They tell so, and have no data', () =>
    withPrinters(async (call) => {
      const { printerId, endpoint } = await call('create_printer', { port: true });
      await call('start_recording', { printerId });
      await call('send_zpl', { printerId, zpl: label('secret') });
      await sendTcp(endpoint, label('secret'));
      await call('wait_for_label', { printerId, after: 1 });
      const stopped = await call('stop_recording', { printerId, returnRecording: true });
      assert.deepEqual(stopped.jobs, { send_zpl: 1, tcp: 1 });
      assert.match(stopped.replayProblem, /no label data/);
      const sent = Buffer.from('secret').toString('base64').slice(0, 7);
      assert.ok(![/secret/, new RegExp(sent)].some((pattern) => pattern.test(JSON.stringify(stopped))));
      await assert.rejects(
        call('replay_recording', { printerId, recordingId: stopped.recordingId }),
        /invalid_arguments: recording: .*Record again with label data/
      );
      const { events } = await call('list_printer_events', { printerId });
      assert.doesNotMatch(JSON.stringify(events), /secret/);
      await assert.rejects(call('stop_recording', { printerId }), /is not recorded/);
    }, PORTS));
});

describe('small answers', DEADLINE, () => {
  const send = (zpl, bytes, use) =>
    withServer({ args: [BUILT], env: { ...PRINTERS, ZPL_MCP_MAX_RESPONSE_BYTES: String(bytes) } }, async (client) => {
      await client.listTools();
      const { printerId } = (await ask(client, 'create_printer', { paper: { width: 2, height: 1 } })).result;
      const first = await client.callTool({ name: 'send_zpl', arguments: { printerId, zpl: label('first') } });
      const answer = await client.callTool({ name: 'send_zpl', arguments: { printerId, zpl } });
      const { result: status } = await ask(client, 'get_printer_status', { printerId });
      await use(answer, status, first);
    });

  test('a job that was accepted always has its receipt', async () => {
    for (const zpl of [
      '~HS'.repeat(8) + label('second'),
      `^XA^SN^HV1,200,${'é\u0001😀'.repeat(20)}^FS^XZ${'~HS'.repeat(9)}${label('second')}`,
      `^XA^FO1,1^XGR:${'NONE'.repeat(2)}.GRF^FS^XZ`.repeat(12) + label('second'),
    ]) {
      await send(zpl, 1024, (answer, status) => {
        assert.equal(answer.isError, undefined, answer.content[0].text);
        assert.ok(Buffer.byteLength(JSON.stringify(answer)) <= 1024);
        const { job, cursor } = answer.structuredContent;
        assert.deepEqual([job, cursor, status.lastJob], [2, 1, 2]);
      });
    }
    await send('~HS'.repeat(8) + label('second'), 1024, ({ structuredContent: { replyCut, reply } }) => {
      assert.equal(replyCut, true);
      assert.ok(reply.length > 0);
    });
  });

  test('without room for a receipt, the job is not accepted', () =>
    send(label('second'), 700, (answer, status, first) => {
      for (const { structuredContent } of [first, answer]) assert.equal(structuredContent.error.code, 'limit_exceeded');
      assert.deepEqual([status.lastJob, status.cursor], [0, 0]);
    }));
});
