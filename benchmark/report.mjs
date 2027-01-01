/**
 * Grades recorded runs of the tasks in tasks.json, and compares those with the MCP server to those without it.
 *
 *   node benchmark/report.mjs runs.json                     show the report as Markdown
 *   node benchmark/report.mjs runs.json --json report.json  also write it to a file, with each run
 *
 * It calls no model. README.md tells what is in a file with runs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { emulator, grade, target, tasks } from './grade.mjs';

const SIDES = ['baseline', 'mcp'];
const ENDS = ['answered', 'timeout', 'error'];
const TOKENS = ['input', 'cachedInput', 'output'];
const TEXTS = ['model', 'date', 'emulator'];

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

/** Throws if the runs cannot be compared. Nobody can leave out a task or a run of only one side. */
function checkRecording({ format, source, limitSeconds, runs, ...others }) {
  const fail = (message) => {
    throw new Error(message);
  };
  if (format !== 1) fail('format must be 1');
  if (source !== 'measured' && source !== 'invented') fail('source must be measured or invented');
  for (const key of TEXTS) if (typeof others[key] !== 'string' || !others[key]) fail(`${key} is missing`);
  if (!(limitSeconds > 0)) fail('limitSeconds must be a number above 0');
  if (!Array.isArray(runs)) fail('runs must be a list');
  for (const [i, { task, side, end, seconds, tokens, answer }] of runs.entries()) {
    const failRun = (message) => fail(`Run ${i + 1}: ${message}`);
    if (!tasks.some(({ id }) => id === task)) failRun(`there is no task ${task}`);
    if (!SIDES.includes(side)) failRun(`side must be one of ${SIDES.join(', ')}`);
    if (!ENDS.includes(end)) failRun(`end must be one of ${ENDS.join(', ')}`);
    if (!(Number.isFinite(seconds) && seconds >= 0)) failRun('seconds must be a number');
    for (const key of TOKENS) if (!isCount(tokens?.[key])) failRun(`tokens.${key} must be a whole number`);
    if (answer !== null && typeof answer !== 'string') failRun('answer must be a text or null');
  }
  for (const { id } of tasks) {
    const [baseline, mcp] = SIDES.map((side) => runs.filter((run) => run.task === id && run.side === side).length);
    if (!baseline || baseline !== mcp) {
      fail(`${id} needs the same number of runs on both sides, and has ${baseline} baseline and ${mcp} mcp`);
    }
  }
}

/** The median, and the spread as the lowest and highest value */
export function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
  return { median, min: sorted[0], max: sorted.at(-1) };
}

function summarizeSide(runs) {
  const tokens = { total: summarize(runs.map(({ totalTokens }) => totalTokens)) };
  for (const key of TOKENS) tokens[key] = summarize(runs.map((run) => run.tokens[key]));
  return {
    runs: runs.length,
    solved: runs.filter(({ solved }) => solved).length,
    seconds: summarize(runs.map(({ seconds }) => seconds)),
    tokens,
    price: runs.every(({ apiPrice }) => Number.isFinite(apiPrice)) ? summarize(runs.map((run) => run.apiPrice)) : null,
  };
}

/**
 * What keeps the server from its target for a task, as a list. The target is a lower median of time and tokens, with at
 * least as many runs solved. An unsolved run counts as slower and larger than all others here, on both sides. Otherwise
 * a fast wrong answer, or a run that fails at the start, would lower the median.
 *
 * share: how much of the tokens and the price of the baseline is allowed, such as 0.5. Without it, the price does not count.
 * With it, an unsolved run of the baseline counts with what it has used, so that its mistakes do not help the server.
 */
export function findMisses(baseline, mcp, share) {
  const solved = [baseline, mcp].map((runs) => runs.filter((run) => run.solved).length);
  const medians = (key) =>
    [baseline, mcp].map(
      (runs) => summarize(runs.map((run) => (run.solved ? (run[key] ?? Infinity) : Infinity))).median
    );
  const isLower = ([before, now]) => now < before;
  const misses = [];
  if (solved[1] < solved[0]) misses.push('solved less often');
  if (solved[1] <= mcp.length / 2) return [...misses, 'not solved in most runs'];
  if (!isLower(medians('seconds'))) misses.push('not faster');
  if (share === undefined) {
    if (!isLower(medians('totalTokens'))) misses.push('not fewer tokens');
    return misses;
  }
  const isWithin = (key) => {
    const [, now] = medians(key);
    return now < Infinity && now <= summarize(baseline.map((run) => run[key] ?? 0)).median * share;
  };
  const allowed = `${Math.round(share * 100)}%`;
  if (!isWithin('totalTokens')) misses.push(`more than ${allowed} of the tokens`);
  if (!isWithin('apiPrice')) misses.push(`more than ${allowed} of the price`);
  return misses;
}

/** Resolves to the report. recording is the content of a file with runs. */
export async function createReport(recording) {
  checkRecording(recording);
  const { runs: recorded, format, ...about } = recording;
  const runs = [];
  for (const run of recorded) {
    const task = tasks.find(({ id }) => id === run.task);
    const { problems } = await grade(task, run.answer);
    // A label that is right by chance when the time is over was not finished
    if (run.end !== 'answered') problems.unshift(run.end === 'timeout' ? 'The time was over' : 'The run has failed');
    const totalTokens = TOKENS.reduce((sum, key) => sum + run.tokens[key], 0);
    runs.push({ ...run, totalTokens, solved: !problems.length, problems });
  }
  const compared = tasks.map(({ id }) => {
    const sides = SIDES.map((side) => runs.filter((run) => run.task === id && run.side === side));
    const misses = findMisses(...sides, target);
    const [baseline, mcp] = sides.map(summarizeSide);
    return { id, isMet: !misses.length, misses, baseline, mcp };
  });
  return { format, ...about, target, grader: emulator, tasks: compared, runs };
}

const number = (value) => value.toLocaleString('en-US', { maximumFractionDigits: 1 });
const spread = ({ median, min, max }) => `${number(median)} (${number(min)} to ${number(max)})`;
const dollars = (price) => (price ? `$${price.median.toFixed(3)}` : '');
const row = (cells) => `| ${cells.map((cell) => String(cell).replace(/[|\\]/g, '\\$&')).join(' | ')} |`;
const table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)];

/** The report as Markdown */
export function formatReport({ source, model, date, emulator: used, grader, limitSeconds, tasks: compared, runs }) {
  const summary = compared.flatMap(({ id, isMet, misses, ...sides }) =>
    SIDES.map((side) => {
      const { runs: count, solved, seconds, tokens, price } = sides[side];
      const outcome = side === 'baseline' ? '' : isMet ? 'met' : `missed: ${misses.join(', ')}`;
      return [id, side, `${solved} of ${count}`, spread(seconds), spread(tokens.total), dollars(price), outcome];
    })
  );
  const each = runs.map(({ task, side, seconds, tokens, problems }, i) => [
    i + 1,
    task,
    side,
    number(seconds),
    ...TOKENS.map((key) => number(tokens[key])),
    problems.length ? problems.join('. ') : 'solved',
  ]);
  return [
    ...(source === 'invented' ? ['**These runs are invented to test the report. They are no results.**', ''] : []),
    `Model ${model}, ${date}, emulator ${used}, graded with ${grader}, at most ${number(limitSeconds)} seconds per run.`,
    `The target is met for ${compared.filter(({ isMet }) => isMet).length} of ${compared.length} tasks.`,
    '',
    ...table(['Task', 'Side', 'Solved', 'Seconds, median', 'Tokens, median', 'Price, median', 'Target'], summary),
    '',
    ...table(['Run', 'Task', 'Side', 'Seconds', 'Input', 'Cached input', 'Output', 'Result'], each),
    '',
    'The emulator has graded the labels. This is no proof about a real printer.',
  ].join('\n');
}

async function main() {
  const { values: options, positionals } = parseArgs({ options: { json: { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 1) throw new Error('Name one file with runs');
  const report = await createReport(JSON.parse(readFileSync(positionals[0], 'utf8')));
  if (options.json) writeFileSync(options.json, `${JSON.stringify(report, null, 2)}\n`);
  console.log(formatReport(report));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
