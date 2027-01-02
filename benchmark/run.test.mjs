/** Tests the run with a script in place of Claude Code, and what the MCP server adds to it. Needs mcp-server/dist. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { SetupError, runAgent } from './agent.mjs';
import { file, prompt, tasks } from './grade.mjs';
import { createReport } from './report.mjs';
import { SERVER, plan, runAll } from './run.mjs';

const CLAUDE = [process.execPath, fileURLToPath(new URL('test/claude.mjs', import.meta.url))];
const MODEL = 'claude-opus-5-6';
const LIMITS = { definitions: 2350, text: 1000, ms: 5000 }; // characters, and the time of one call
const LAYOUT = '# Blue Widget | > Lot 42\n---\n| Width | 40 mm |\n| Weight | 120 g |\n[code128 WID-42]';
const broken = tasks.find(({ id }) => id === 'shipping-broken');
const { cases } = JSON.parse(readFileSync(new URL('../fixtures/tools.json', import.meta.url), 'utf8'));

const folder = mkdtempSync(path.join(tmpdir(), 'benchmark-'));
after(() => rmSync(folder, { recursive: true }));

const usage = {
  input_tokens: 10,
  cache_creation_input_tokens: 100,
  cache_read_input_tokens: 1000,
  output_tokens: 50,
};
const answer = (id, ...content) => ({ type: 'assistant', message: { id, content, usage } });
const use = (name, input) => ({ type: 'tool_use', name, input });
const result = {
  type: 'result',
  is_error: false,
  duration_ms: 1500,
  usage,
  total_cost_usd: 0.25,
  modelUsage: { a: {} },
};

let started = 0;
/** Runs start() with this script for Claude Code. Resolves to { value, sessions }, with what each session has got */
async function withScript(script, start) {
  const log = path.join(folder, `log-${started++}`);
  Object.assign(process.env, { SCRIPT: JSON.stringify(script), LOG: log });
  const value = await start();
  return { value, sessions: readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) };
}
const options = { claude: CLAUDE, model: MODEL, effort: 'medium', limitSeconds: 60 };
const start = (changes) => runAgent({ ...options, prompt, file, label: broken.label, ...changes });

test('a run has the tokens and time of Claude Code, and the file at the end', async () => {
  const events = [
    'init',
    answer('1', use('Read', { file_path: 'a' })),
    answer('1', use('Edit', { old_string: 'b' })),
    answer('2'),
    result,
  ];
  const { value, sessions } = await withScript({ events, file: '^XA^XZ' }, start);
  assert.deepEqual(value, {
    end: 'answered',
    seconds: 1.5,
    tokens: { input: 110, cachedInput: 1000, output: 50 },
    answer: '^XA^XZ',
    requests: 2,
    calls: ['Read', 'Edit'],
    inputs: [{ file_path: 'a' }, { old_string: 'b' }],
    apiPrice: 0.25,
    modelUsage: { a: {} },
    claudeCode: '0.0.0',
  });
  assert.deepEqual(sessions[0].files, [file]);
});

test('the folder is empty if the agent has to write the label', async () => {
  const { value, sessions } = await withScript({ events: ['init', result] }, () => start({ label: undefined }));
  assert.deepEqual([value.answer, sessions[0].files], [null, []]);
});

test('both sides start the same, except for the server', async () => {
  const script = { events: ['init', result] };
  const {
    sessions: [baseline],
  } = await withScript(script, start);
  const {
    sessions: [mcp],
  } = await withScript(script, () => start({ server: SERVER }));
  const differing = mcp.args.filter((argument, i) => argument !== baseline.args[i]);
  assert.equal(differing.length, 2);
  assert.match(differing[0], /mcp-server/);
  assert.equal(differing[1], 'Edit,Read,Write,mcp__labels');
  assert.doesNotMatch(baseline.args.join(' '), /emulator|zpl-printer|mcp__/i);
});

test('a run uses the subscription, and not a key that is set', async () => {
  const others = { ANTHROPIC_API_KEY: 'test', CLAUDE_CODE_SESSION: 'test', CLAUDECODE: '1' };
  Object.assign(process.env, others);
  try {
    const { sessions } = await withScript({ events: ['init', result] }, start);
    for (const name of Object.keys(others)) assert.equal(sessions[0].env[name], undefined, name);
  } finally {
    for (const name of Object.keys(others)) delete process.env[name];
  }
});

test('a run that fails or takes too long is recorded', async () => {
  const failed = await withScript({ events: ['init', answer('1'), { ...result, is_error: true }] }, start);
  assert.equal(failed.value.end, 'error');
  const script = { events: ['init', answer('1'), answer('2')], wait: 60000 };
  const { value: late } = await withScript(script, () => start({ limitSeconds: 2 }));
  assert.deepEqual([late.end, late.answer, late.tokens.output], ['timeout', broken.label, 100]);
  assert.ok(late.seconds >= 2 && late.seconds < 20);
});

test('a problem that is not the fault of the agent stops the benchmark', async () => {
  const stopped = { ...result, is_error: true, terminal_reason: 'api_error', result: 'Not signed in' };
  const other = (changes) => ({ type: 'init', changes });
  for (const [events, problem] of [
    [['init', stopped], /Not signed in/],
    [['init'], /without a result/],
    [[other({ apiKeySource: 'user' }), result], /uses an API key/],
    [[other({ tools: ['Bash', 'Edit', 'Read', 'Write'] }), result], /other tools than planned/],
    [['init', { type: 'rate_limit_event', rate_limit_info: { isUsingOverage: true } }, result], /cost extra/],
  ]) {
    await assert.rejects(
      withScript({ events }, start),
      (err) => err instanceof SetupError && problem.test(err.message)
    );
  }
  const missing = [other({ mcp_servers: [{ name: 'labels', status: 'failed' }] }), result];
  await assert.rejects(
    withScript({ events: missing }, () => start({ server: SERVER })),
    /server has not started/
  );
  await assert.rejects(start({ claude: [path.join(folder, 'missing')] }), /does not start/);
});

test('every round has each task once on both sides, in a mixed order', () => {
  const planned = plan(3).map(({ task, side }) => `${task.id} ${side}`);
  const size = tasks.length * 2;
  for (let i = 0; i < 3; i++) assert.equal(new Set(planned.slice(i * size, (i + 1) * size)).size, size);
  assert.notDeepEqual(
    plan(1, () => 0),
    plan(1, () => 0.99)
  );
});

test('the runs make a report, and are saved one by one', async () => {
  const saved = [];
  const save = ({ runs }) => saved.push(runs.length);
  const { value: recording } = await withScript({ events: ['init', result] }, () =>
    runAll({ ...options, runs: 1, save })
  );
  assert.deepEqual(
    saved,
    Array.from({ length: tasks.length * 2 }, (_, i) => i + 1)
  );
  const report = await createReport(recording);
  const solved = report.tasks.filter(({ mcp }) => mcp.solved).map(({ id }) => id);
  assert.deepEqual(solved, ['correct-label', 'correct-full']); // nothing has been changed
});

test('the server stays within its limits for the size of its tools and the size and time of its results', async () => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: SERVER[0], args: SERVER.slice(1), cwd: tmpdir() }));
  try {
    const { tools } = await client.listTools();
    const sent = tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema }));
    const { length } = JSON.stringify(sent);
    assert.ok(length <= LIMITS.definitions, `The definitions have ${length} characters`);
    for (const { id, zpl } of cases) {
      for (const { name } of tools) {
        const started = performance.now();
        const input = name === 'write_labels' ? { layout: LAYOUT, paper: '4x6in 203dpi' } : { zpl };
        const { content } = await client.callTool({ name, arguments: input });
        const ms = performance.now() - started;
        const text = content.map((part) => part.text ?? '').join('');
        assert.ok(text.length <= LIMITS.text, `${name} answers ${id} with ${text.length} characters`);
        assert.ok(ms <= LIMITS.ms, `${name} needs ${Math.round(ms)} ms for ${id}`);
      }
    }
  } finally {
    await client.close();
  }
});
