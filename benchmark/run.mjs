/**
 * Lets Claude Code work on all tasks, with and without the MCP server, and writes the report:
 *
 *   node benchmark/run.mjs                           tells what it would do, and starts nothing
 *   node benchmark/run.mjs --start --out results     does it, with the subscription that Claude Code is signed in with
 *
 * --runs (5) for each task and side, --model (claude-opus-5-6), --effort (medium), --limit-seconds (300) for each run.
 * BENCHMARK_TASKS=new-tasks.json takes the tasks of that file. README.md tells how to install it. CI never runs it with a model.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runAgent } from './agent.mjs';
import { emulator, file, prompt, taskFile, tasks } from './grade.mjs';
import { createReport, formatReport } from './report.mjs';

const SERVER_FILE = fileURLToPath(new URL('../mcp-server/dist/index.js', import.meta.url));
export const SERVER = [process.execPath, SERVER_FILE];

/** All runs, as [{ task, side }]. Each round has every task on both sides once, in a random order. */
export function plan(runs, random = Math.random) {
  const shuffle = (list) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  const round = () => tasks.flatMap((task) => ['baseline', 'mcp'].map((side) => ({ task, side })));
  return Array.from({ length: runs }, () => shuffle(round())).flat();
}

/**
 * Runs the plan, and resolves to the recording. save(recording) is called after each run, so that nothing is lost when
 * a later one throws, for example because the limit of the plan is reached.
 */
export async function runAll({ claude, model, effort, runs, limitSeconds, save = () => {}, log = () => {} }) {
  const date = new Date().toISOString().slice(0, 10);
  const recording = { format: 1, source: 'measured', model, date, emulator, effort, limitSeconds, taskFile, runs: [] };
  const planned = plan(runs);
  for (const { task, side } of planned) {
    const server = side === 'mcp' ? SERVER : undefined;
    const asked = task.description ? `${prompt}\n\n${task.description}` : prompt;
    const { label } = task; // none, if the agent has to write it
    const run = await runAgent({ claude, model, effort, prompt: asked, file, label, server, limitSeconds });
    recording.runs.push({ task: task.id, side, ...run });
    save(recording);
    log(`${recording.runs.length} of ${planned.length}: ${task.id}, ${side}, ${run.end} after ${run.seconds} s`);
  }
  return recording;
}

function readNumber(name, text) {
  const value = Number(text);
  if (!(value > 0) || !Number.isFinite(value)) throw new Error(`--${name} must be a number above 0`);
  return value;
}

async function main() {
  const { values } = parseArgs({
    options: {
      start: { type: 'boolean', default: false },
      runs: { type: 'string', default: '5' },
      model: { type: 'string', default: 'claude-opus-5-6' },
      effort: { type: 'string', default: 'medium' },
      'limit-seconds': { type: 'string', default: '300' },
      out: { type: 'string', default: 'benchmark-results' },
    },
  });
  const { model, effort, out } = values;
  const runs = readNumber('runs', values.runs);
  if (!Number.isInteger(runs)) throw new Error('--runs must be a whole number');
  const limitSeconds = readNumber('limit-seconds', values['limit-seconds']);
  const count = runs * tasks.length * 2;
  console.log(
    `${count} runs of ${model} with effort ${effort} on ${taskFile}, at most ${Math.ceil((count * limitSeconds) / 60)} minutes.`
  );
  console.log('They count towards the limits of the Claude subscription that Claude Code is signed in with.');
  if (!values.start) return console.log('Nothing has started. Add --start to do it');
  if (!existsSync(SERVER_FILE)) throw new Error('Build the MCP server first, see README.md');

  mkdirSync(out, { recursive: true });
  const write = (name, text) => writeFileSync(path.join(out, name), text);
  const save = (recording) => write('runs.json', `${JSON.stringify(recording, null, 2)}\n`);
  const report = await createReport(await runAll({ model, effort, runs, limitSeconds, save, log: console.log }));
  write('report.json', `${JSON.stringify(report, null, 2)}\n`);
  write('report.md', `${formatReport(report)}\n`);
  console.log(`\n${formatReport(report)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
