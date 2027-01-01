import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { grade, prompt, tasks } from './grade.mjs';
import { createReport, findMisses, formatReport, summarize } from './report.mjs';

const RECORDING = new URL('recorded/invented.json', import.meta.url);
const recording = JSON.parse(readFileSync(RECORDING, 'utf8'));
const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const later = ['new-tasks.json', 'trial-5-tasks.json'].map(read);
const find = (id) => tasks.find((task) => task.id === id);

/** Grades the solution of a task after a change, which must change something */
function gradeChanged(id, before, after) {
  const { solution } = find(id);
  const answer = solution.replace(before, after);
  assert.notEqual(answer, solution);
  return grade(find(id), answer);
}

/** What findMisses() says about runs such as ['mcp', 10, 100], with seconds, tokens and whether it is solved */
function missesOf(...runs) {
  const graded = runs.map(([side, seconds, totalTokens, solved = true]) => ({ side, seconds, totalTokens, solved }));
  return findMisses(...['baseline', 'mcp'].map((side) => graded.filter((run) => run.side === side)));
}

test('the solution of every task is solved, and its label is not, unless it was right', async () => {
  for (const task of [...tasks, ...later.flatMap(({ tasks }) => tasks)]) {
    assert.deepEqual(await grade(task, task.solution), { solved: true, problems: [] }, task.id);
    assert.equal((await grade(task, task.label)).solved, task.mistake === null, task.id);
  }
});

test('the prompt tells the baseline nothing about the emulator, and not which label is wrong', () => {
  for (const file of later) assert.equal(file.prompt, prompt);
  assert.doesNotMatch(prompt, /emulat|mcp|tool|server|validate|render|scan_/i);
  for (const { id } of tasks) assert.ok(!prompt.includes(id));
});

test('shipping-broken is the same label as in the fixtures of the tools', () => {
  const { cases } = JSON.parse(readFileSync(new URL('../fixtures/tools.json', import.meta.url), 'utf8'));
  const zplOf = (id) => cases.find((fixture) => fixture.id === id).zpl;
  const { label, solution } = find('shipping-broken');
  assert.deepEqual([label, solution], [zplOf('shipping-broken'), zplOf('shipping-fixed')]);
});

test('another good place for the corrected field is solved too', async () => {
  assert.equal((await gradeChanged('shipping-broken', '^FO120,280', '^FO60,400')).solved, true);
  assert.equal((await gradeChanged('unreadable-barcode', '^FO160,300', '^FO400,500')).solved, true);
  assert.equal((await gradeChanged('qr-over-text', '^BQN,2,7', '^BQN,2,5')).solved, true);
  assert.equal((await gradeChanged('text-block', '^FB732,4', '^FB732,6')).solved, true);
  assert.equal((await gradeChanged('wide-text', '^A0N,40,40', '^A0N,48,40')).solved, true);
});

test('a label without mistakes is not solved if something else has changed', async () => {
  const cases = [
    ['shipping-broken', 'TEST-10482', 'TEST-10483', /^The texts are/],
    ['shipping-broken', '0012345678', '12345678', /^The barcodes read from the image are/],
    ['shipping-broken', '^BCN,120,Y,N,N', '^B3N,N,120,Y,N', /^The barcodes read from the image are/],
    ['shipping-broken', '^FO40,110^GB732,4,4^FS\n', '', /^\d+ dots differ/],
    ['wrong-command', '^FO40,110', '^FO40,112', /^\d+ dots differ/],
    ['unreadable-barcode', /\^FO160,300.*\n/, '', /^The texts are/],
    ['correct-label', '^XZ', '^FX checked^FS\n^XZ', /^The label was right/],
  ];
  for (const [id, before, after, problem] of cases) {
    const { solved, problems } = await gradeChanged(id, before, after);
    assert.equal(solved, false);
    assert.ok(
      problems.some((text) => problem.test(text)),
      `${id}: ${problems.join('. ')}`
    );
  }
});

test('no label, no ZPL and two labels are not solved', async () => {
  const task = find('wrong-command');
  for (const answer of [null, '', 'I have corrected it', task.solution.repeat(2)]) {
    assert.equal((await grade(task, answer)).solved, false);
  }
});

test('other line ends do not count as a change', async () => {
  const task = find('correct-label');
  assert.equal((await grade(task, task.label.trimEnd().replaceAll('\n', '\r\n'))).solved, true);
});

test('the median of an even number of values is between the two in the middle', () => {
  assert.deepEqual(summarize([30, 1, 2]), { median: 2, min: 1, max: 30 });
  assert.deepEqual(summarize([10, 9, 100, 2]), { median: 9.5, min: 2, max: 100 });
});

test('the target needs less time, fewer tokens and as many solved runs', () => {
  const baseline = ['baseline', 20, 200];
  assert.deepEqual(missesOf(baseline, ['mcp', 10, 100]), []);
  assert.deepEqual(missesOf(baseline, ['mcp', 20, 100]), ['not faster']);
  assert.deepEqual(missesOf(baseline, ['mcp', 10, 200]), ['not fewer tokens']);
  assert.deepEqual(missesOf(baseline, ['mcp', 30, 300]), ['not faster', 'not fewer tokens']);
});

test('a fast run that is not solved helps neither side', () => {
  const mcp = ['mcp', 10, 100];
  const wrong = (side) => [side, 1, 1, false];
  const slow = ['baseline', 20, 200];
  assert.deepEqual(missesOf(slow, wrong('mcp')), ['solved less often', 'not solved in most runs']);
  assert.deepEqual(missesOf(wrong('baseline'), wrong('mcp')), ['not solved in most runs']);
  assert.deepEqual(missesOf(slow, slow, slow, mcp, mcp, wrong('mcp')), ['solved less often']);
  assert.deepEqual(missesOf(wrong('baseline'), mcp), []);
});

test('the report of the recorded runs has every run, also those that are not solved', async () => {
  const report = await createReport(recording);
  assert.equal(report.runs.length, recording.runs.length);
  const overview = report.tasks.map(({ id, baseline, mcp, misses }) => [id, baseline.solved, mcp.solved, misses]);
  assert.deepEqual(overview, [
    ['shipping-broken', 0, 2, []],
    ['wrong-command', 2, 2, ['not faster', 'not fewer tokens']],
    ['missing-format', 2, 1, ['solved less often', 'not solved in most runs']],
    ['unreadable-barcode', 0, 1, ['not solved in most runs']],
    ['correct-label', 1, 2, []],
    ['wide-barcode', 0, 2, []],
    ['qr-over-text', 0, 2, []],
    ['text-block', 0, 2, []],
    ['wide-text', 0, 2, []],
    ['correct-full', 2, 2, []],
  ]);
  const { seconds, tokens } = report.tasks[0].baseline;
  assert.deepEqual(seconds, { median: 50, min: 40, max: 60 });
  assert.deepEqual(tokens.total, { median: 12700, min: 10800, max: 14600 });
  assert.deepEqual(tokens.cachedInput, { median: 7000, min: 6000, max: 8000 });

  const isLate = ({ end }) => end === 'timeout';
  assert.equal(recording.runs.find(isLate).answer, find('unreadable-barcode').solution);
  assert.deepEqual(report.runs.find(isLate).problems, ['The time was over']); // although the label is right

  const text = formatReport(report);
  assert.match(text, /^\*\*These runs are invented/);
  assert.match(text, /The target is met for 7 of 10 tasks/);
  assert.match(text, /\| wrong-command \| mcp \| 2 of 2 \| .* \| missed: not faster, not fewer tokens \|/);
  assert.doesNotMatch(formatReport({ ...report, source: 'measured' }), /invented/);
});

test('runs that cannot be compared are refused', async () => {
  const change = (changed) => createReport({ ...recording, ...changed });
  const changeRun = (changed) => change({ runs: [{ ...recording.runs[0], ...changed }, ...recording.runs.slice(1)] });
  await assert.rejects(change({ source: undefined }), /source must be/);
  await assert.rejects(change({ model: '' }), /model is missing/);
  await assert.rejects(change({ runs: recording.runs.slice(1) }), /same number of runs on both sides/);
  await assert.rejects(change({ runs: [] }), /0 baseline and 0 mcp/);
  await assert.rejects(changeRun({ task: 'other' }), /Run 1: there is no task other/);
  await assert.rejects(changeRun({ seconds: null }), /Run 1: seconds/);
  await assert.rejects(changeRun({ tokens: { input: 1, output: 1 } }), /Run 1: tokens.cachedInput/);
  await assert.rejects(changeRun({ answer: undefined }), /Run 1: answer/);
});

test('the command shows the table and writes the JSON', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'benchmark-'));
  try {
    const json = path.join(folder, 'report.json');
    const command = fileURLToPath(new URL('report.mjs', import.meta.url));
    const output = execFileSync(process.execPath, [command, fileURLToPath(RECORDING), '--json', json], {
      encoding: 'utf8',
    });
    assert.match(output, /\| Task \| Side \| Solved \|/);
    assert.equal(JSON.parse(readFileSync(json, 'utf8')).tasks.length, tasks.length);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
