/**
 * Lets a model work on all tasks, with and without the MCP server, and writes the report. This costs money:
 *
 *   node benchmark/run.mjs                                shows what it would cost, and calls nothing
 *   node benchmark/run.mjs --max-cost 10 --out results    runs it, and stops before it costs much more than 10 dollars
 *
 * --runs (5) for each task and side, --model (claude-opus-5-6), --effort (medium), --limit-seconds (300) for each run.
 * README.md tells how to install it. CI never runs it with a model.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { mcpTools } from '@anthropic-ai/sdk/helpers/beta/mcp';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { costOf, findPrices, runAgent } from './agent.mjs';
import { emulator, file, prompt, tasks } from './grade.mjs';
import { createReport, formatReport } from './report.mjs';

const SERVER = fileURLToPath(new URL('../mcp-server/dist/index.js', import.meta.url));

// A guess of the tokens of one run, until there are measured ones. It is meant to be too high rather than too low
const GUESS = {
  baseline: { input: 1000, cacheWrite: 10000, cacheRead: 30000, output: 8000 },
  mcp: { input: 1000, cacheWrite: 15000, cacheRead: 80000, output: 8000 },
};

/** The dollars that all runs may cost */
export function estimate({ model, runs }) {
  const prices = findPrices(model);
  return Object.values(GUESS).reduce((sum, tokens) => sum + costOf(prices, tokens) * runs * tasks.length, 0);
}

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

/** Runs use(tools) with a new MCP server */
export async function withTools(use) {
  // Not in the repository, and without the key of the API
  const { ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ...env } = process.env;
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: tmpdir(), env });
  const client = new Client({ name: 'zpl-printer-benchmark', version: '1.0.0' });
  await client.connect(transport);
  try {
    return await use(mcpTools((await client.listTools()).tools, client));
  } finally {
    await client.close();
  }
}

/**
 * Runs the plan. Resolves to { recording, isComplete }. save(recording) is called after each run, so that nothing that
 * was paid for is lost. It stops when the runs so far have cost maxCost dollars.
 */
export async function runAll({
  messages,
  model,
  effort,
  runs,
  limitSeconds,
  maxCost,
  save = () => {},
  log = () => {},
}) {
  const date = new Date().toISOString().slice(0, 10);
  const recording = { format: 1, source: 'measured', model, date, emulator, effort, limitSeconds, runs: [] };
  const planned = plan(runs);
  let cost = 0;
  for (const { task, side } of planned) {
    if (cost >= maxCost) return { recording, isComplete: false };
    const options = { messages, model, effort, prompt, file, label: task.label, limitSeconds };
    const run = (tools) => runAgent({ ...options, tools });
    const result = side === 'mcp' ? await withTools(run) : await run();
    cost += result.cost;
    recording.runs.push({ task: task.id, side, ...result });
    save(recording);
    const count = `${recording.runs.length} of ${planned.length}`;
    log(`${count}: ${task.id}, ${side}, ${result.end} after ${result.seconds} s, $${cost.toFixed(2)} so far`);
  }
  return { recording, isComplete: true };
}

function readNumber(name, text) {
  const value = Number(text);
  if (!(value > 0) || !Number.isFinite(value)) throw new Error(`--${name} must be a number above 0`);
  return value;
}

async function main() {
  const { values } = parseArgs({
    options: {
      runs: { type: 'string', default: '5' },
      model: { type: 'string', default: 'claude-opus-5-6' },
      effort: { type: 'string', default: 'medium' },
      'limit-seconds': { type: 'string', default: '300' },
      'max-cost': { type: 'string' },
      out: { type: 'string', default: 'benchmark-results' },
    },
  });
  const { model, effort, out } = values;
  const runs = readNumber('runs', values.runs);
  if (!Number.isInteger(runs)) throw new Error('--runs must be a whole number');
  const limitSeconds = readNumber('limit-seconds', values['limit-seconds']);
  const expected = estimate({ model, runs });
  console.log(
    `${runs * tasks.length * 2} runs of ${model} with effort ${effort} cost about $${expected.toFixed(2)}. This is a guess.`
  );
  if (values['max-cost'] === undefined) return console.log('Nothing was called. Start it with --max-cost <dollars>');
  const maxCost = readNumber('max-cost', values['max-cost']);

  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const { messages } = new Anthropic(); // finds the key or the sign-in itself
  mkdirSync(out, { recursive: true });
  const write = (name, text) => writeFileSync(path.join(out, name), text);
  const save = (recording) => write('runs.json', `${JSON.stringify(recording, null, 2)}\n`);
  const settings = { messages, model, effort, runs, limitSeconds, maxCost, save, log: console.log };
  const { recording, isComplete } = await runAll(settings);
  if (!isComplete) {
    throw new Error(`Stopped at --max-cost. The runs so far are in ${path.join(out, 'runs.json')}, without a report`);
  }
  const report = await createReport(recording);
  write('report.json', `${JSON.stringify(report, null, 2)}\n`);
  write('report.md', `${formatReport(report)}\n`);
  console.log(`\n${formatReport(report)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
