/** Runs the tools on a printer in this process, whose clock only moves when a test moves it. */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ManualClock } from '../../core/index.js';
import { readLimits } from '../src/limits.mjs';
import { openSession } from '../src/printers/session.mjs';
import { printerTools } from '../src/printers/tools/index.mjs';

const LABEL = '^XA^FO9,9^A0N,30^FDx^FS^XZ';

let clock;
let session;

async function open(options = {}) {
  const { input } = printerTools.find(({ name }) => name === 'create_printer');
  clock = new ManualClock();
  session = await openSession({ id: 'printer', options: input.parse(options), limits: readLimits({}), clock });
}
beforeEach(() => open());

const call = async (name, args = {}) => {
  const { input, run } = printerTools.find((tool) => tool.name === name);
  return (await run(input.parse({ printerId: 'printer', ...args }), { session })).result;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

test('a duplicate at the last moment counts, and one after it does not', async () => {
  for (const [at, verdict] of [
    [999, 'failed'],
    [1001, 'passed'],
  ]) {
    await open();
    const answer = call('assert_print_job', { after: 0, waitMs: 1000 });
    await session.printer.receive(LABEL);
    await clock.advance(at);
    await session.printer.receive(LABEL);
    await clock.advance(1);
    assert.equal((await answer).verdict, verdict, `${at} ms`);
  }
});

test('a job at the speed of a printer is accepted first, and its label comes later', async () => {
  await open({ simulateSpeed: true });
  const { state, waiting, cursor } = await call('send_zpl', { zpl: LABEL });
  assert.deepEqual([state, waiting], ['accepted', 1]);
  const answer = call('wait_for_label', { after: cursor, waitMs: 10000 });
  await settle(); // it is drawn
  await clock.advance(10000);
  const { status, label } = await answer;
  assert.equal(status, 'printed');
  assert.equal(label.job, 1);
});

test('~JA leaves the copy that is on its way', async () => {
  await open({ simulateSpeed: true });
  await call('send_zpl', { zpl: LABEL.replace('^XZ', '^PQ5^XZ') });
  await settle();
  await call('send_zpl', { zpl: '~JA' });
  await clock.advance(60000);
  const [job] = (await call('list_print_jobs')).jobs;
  assert.deepEqual([job.state, job.printed, job.cancelled, job.waiting], ['cancelled', 1, 4, 0]);
});

test('old labels, jobs and events are forgotten, and a cursor before them tells so', async () => {
  await call('send_zpl', { zpl: LABEL.replace('^XZ', '^PQ201^XZ') });
  const old = await call('wait_for_label', { after: 0 });
  assert.deepEqual([old.status, old.label, old.cursor], ['expired', null, 1]);
  assert.equal((await call('wait_for_label', { after: old.cursor })).cursor, 2);
  const check = (args) => call('assert_print_job', { waitMs: 0, ...args });
  const many = await check({ after: 0 });
  assert.deepEqual([many.verdict, many.reasons], ['failed', ['too_many', 'expired']]);
  for (let i = 0; i < 500; i++) session.printer.receive('~HS');
  const listed = await call('list_print_jobs');
  assert.deepEqual([listed.expired, listed.jobs[0].job], [true, 2]);
  assert.equal((await call('list_print_jobs', { afterJob: 1 })).expired, false);
  assert.equal((await call('list_printer_events')).expired, true);
});

test('a recording ends after 10 minutes, and tells so', async () => {
  await call('start_recording');
  await clock.advance(600000);
  assert.equal((await call('get_printer_status')).recording, 'ended');
  await call('send_zpl', { zpl: '~HS' });
  const { endedBy, durationMs, events } = await call('stop_recording');
  assert.deepEqual([endedBy, durationMs, events], ['duration', 600000, {}]);
});

test('a recording with too much data tells so, and the last three are kept', async () => {
  const ids = [];
  for (let i = 0; i < 4; i++) {
    await call('start_recording', { replayable: true });
    if (i === 3) session.printer.receive('x'.repeat(4000001));
    const { recordingId, endedBy } = await call('stop_recording');
    ids.push(recordingId);
    assert.equal(endedBy, i === 3 ? 'size' : 'stop');
  }
  assert.throws(() => session.recordings.find(ids[0]), /no such recording/);
  for (const id of ids.slice(1)) assert.ok(session.recordings.find(id));
});

test('a submission counts as long as its label is kept, and what is not known is told', async () => {
  const check = async (args) => {
    const { verdict, submitted, submittedCut, emitted } = await call('assert_print_job', { waitMs: 0, ...args });
    return [verdict, submitted, submittedCut, emitted];
  };
  const ask = (times) => {
    for (let i = 0; i < times; i++) session.printer.receive('~HS');
  };
  await call('send_zpl', { zpl: LABEL });
  ask(499);
  assert.deepEqual(await check({ after: 0, job: 1 }), ['passed', 1, false, 1]);
  ask(1); // job 1 is not kept any more
  assert.equal((await call('list_print_jobs')).expired, true);
  for (const job of [1, undefined]) assert.deepEqual(await check({ after: 0, job }), ['passed', 1, false, 1]);
  assert.deepEqual(await check({ after: 0, job: 2, count: 0 }), ['passed', 0, false, 0]);
  ask(1);
  assert.deepEqual(await check({ after: 0, job: 2, count: 0 }), ['passed', 0, true, 0]); // it could have asked

  // A label that never came out leaves nothing behind
  await open();
  await call('set_printer_fault', { fault: 'paper_out' });
  await call('send_zpl', { zpl: LABEL });
  await call('send_zpl', { zpl: '~JA' });
  assert.deepEqual(await check({ after: 0, count: 0 }), ['passed', 1, false, 0]);
  ask(500);
  assert.deepEqual(await check({ after: 0, count: 0 }), ['passed', 0, true, 0]);
});
