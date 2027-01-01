/** Tests the run with a script in place of a model, and what the MCP server adds to it. Needs mcp-server/dist. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createEditor, runAgent } from './agent.mjs';
import { file, prompt, tasks } from './grade.mjs';
import { createReport } from './report.mjs';
import { estimate, plan, runAll, withTools } from './run.mjs';

const MODEL = 'claude-opus-5-6';
const EDIT = 'str_replace_based_edit_tool';
const LIMITS = { definitions: 8600, text: 1000, ms: 5000 }; // characters, and the time of one call
// What a tool gets for a label, if that is more or something else than the ZPL
const ARGUMENTS = {
  get_command_reference: () => ({ names: ['^BC', '^FO'] }),
  compare_labels: (zpl) => ({ zpl, referenceZpl: zpl }),
};
const broken = tasks.find(({ id }) => id === 'shipping-broken');
const { cases } = JSON.parse(readFileSync(new URL('../fixtures/tools.json', import.meta.url), 'utf8'));

const usage = {
  input_tokens: 10,
  cache_creation_input_tokens: 100,
  cache_read_input_tokens: 1000,
  output_tokens: 50,
};
const use = (name, input) => ({ type: 'tool_use', id: `id-${name}`, name, input });
const ask = (...content) => ({ stop_reason: 'tool_use', content, usage });
const answer = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done' }], usage };
const create = (text) => use(EDIT, { command: 'create', path: file, file_text: text });

/** A client whose model gives these answers, one after the other. requests are copies of what it was sent. */
function script(...answers) {
  const requests = [];
  const messages = {
    async create(request) {
      requests.push(structuredClone(request));
      return answers[requests.length - 1];
    },
  };
  return { messages, requests };
}

const start = ({ messages }, options) =>
  runAgent({
    messages,
    model: MODEL,
    effort: 'medium',
    prompt,
    file,
    label: broken.label,
    limitSeconds: 60,
    ...options,
  });

test('a run adds up the tokens of all requests, and has the file at the end', async () => {
  const model = script(ask(use(EDIT, { command: 'view', path: `/repo/${file}` })), ask(create('^XA^XZ')), answer);
  const run = await start(model);
  assert.equal(run.end, 'answered');
  assert.equal(run.answer, '^XA^XZ');
  assert.deepEqual(run.tokens, { input: 330, cachedInput: 3000, output: 150 });
  assert.ok(Math.abs(run.cost - (30 * 4 + 300 * 5 + 3000 * 0.2 + 150 * 20) / 1e6) < 1e-12);
  assert.deepEqual([run.requests, run.calls], [3, [EDIT, EDIT]]);
  const [{ content }] = model.requests[1].messages.at(-1).content;
  assert.match(content, /^1\t\^XA\^CI28\n2\t/);
});

test('both sides get the same request, except for the tools of the server', async () => {
  const baseline = script(answer);
  const mcp = script(answer);
  await start(baseline);
  await withTools((tools) => start(mcp, { tools }));
  const [[{ tools: few, ...request }], [{ tools: many, ...other }]] = [baseline.requests, mcp.requests];
  assert.deepEqual(request, other);
  assert.deepEqual(few, many.slice(0, 1));
  assert.deepEqual(
    many.map(({ name }) => name),
    [
      EDIT,
      'validate_label',
      'render_label',
      'scan_barcodes',
      'inspect_label',
      'get_command_reference',
      'compare_labels',
    ]
  );
  assert.doesNotMatch(JSON.stringify(baseline.requests), /emulator|mcp/i);
});

test('the model gets the text and the image of the server, and its errors', async () => {
  const model = script(
    ask(use('validate_label', { zpl: broken.label }), use('render_label', { zpl: broken.label })),
    ask(use('validate_label', { text: 1 })),
    answer
  );
  const run = await withTools((tools) => start(model, { tools }));
  assert.equal(run.end, 'answered');
  const [checked, drawn] = model.requests[1].messages.at(-1).content;
  assert.match(checked.content[0].text, /^Verdict: warnings/);
  assert.equal(drawn.content[1].source.media_type, 'image/png');
  const [failed] = model.requests[2].messages.at(-1).content;
  assert.equal(failed.is_error, true);
  assert.match(JSON.stringify(failed.content), /invalid_arguments/);
});

test('a mistake with the editor is told to the model, and changes nothing', () => {
  const files = new Map([[file, 'a\nb\na']]);
  const edit = createEditor(files);
  for (const [input, problem] of [
    [{ command: 'str_replace', path: file, old_str: 'a', new_str: 'c' }, /in the file 2 times/],
    [{ command: 'str_replace', path: file, old_str: 'x', new_str: 'c' }, /in the file 0 times/],
    [{ command: 'str_replace', path: 'other.zpl', old_str: 'a', new_str: 'c' }, /no file other.zpl/],
    [{ command: 'insert', path: file, insert_line: 9, insert_text: 'c' }, /no such line/],
    [{ command: 'undo_edit', path: file }, /no command undo_edit/],
  ]) {
    assert.throws(() => edit(input), problem);
  }
  assert.equal(files.get(file), 'a\nb\na');
  edit({ command: 'str_replace', path: file, old_str: 'b', new_str: '$&' });
  edit({ command: 'insert', path: file, insert_line: 1, insert_text: 'c\n' });
  assert.equal(files.get(file), 'a\nc\n$&\na');
  assert.equal(edit({ command: 'view', path: file, view_range: [2, 3] }), '2\tc\n3\t$&');
});

test('a run that fails or takes too long is recorded, and not thrown', async () => {
  const refused = await start(script({ ...answer, stop_reason: 'refusal' }));
  assert.deepEqual([refused.end, refused.tokens.output], ['error', 50]);
  const create = (request, { signal }) =>
    new Promise((resolve, reject) => {
      const wait = setTimeout(() => {}, 60000); // the timer of a signal does not keep the process
      signal.addEventListener('abort', () => reject(signal.reason, clearTimeout(wait)));
    });
  const late = await start({ messages: { create } }, { limitSeconds: 0.05 });
  assert.equal(late.end, 'timeout');
  assert.equal(late.answer, broken.label);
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

test('the runs make a report, and stop when they have cost enough', async () => {
  const messages = { create: async () => answer };
  const settings = { messages, model: MODEL, effort: 'medium', runs: 1, limitSeconds: 60 };
  let saved = 0;
  const { recording, isComplete } = await runAll({ ...settings, maxCost: 1, save: () => saved++ });
  assert.equal(isComplete, true);
  assert.equal(saved, tasks.length * 2);
  const report = await createReport(recording);
  assert.deepEqual(
    report.tasks.filter(({ mcp }) => mcp.solved).map(({ id }) => id),
    ['correct-label'] // nothing has been changed
  );
  const stopped = await runAll({ ...settings, maxCost: 0.001 });
  assert.deepEqual([stopped.isComplete, stopped.recording.runs.length], [false, 1]);
});

test('the estimate grows with the runs, and needs a model with known prices', () => {
  assert.ok(estimate({ model: MODEL, runs: 1 }) > 0);
  assert.equal(estimate({ model: MODEL, runs: 4 }), 4 * estimate({ model: MODEL, runs: 1 }));
  assert.throws(() => estimate({ model: 'other', runs: 1 }), /No prices are known for other/);
});

test('the server stays within its limits for the size of its tools and the size and time of its results', async () => {
  await withTools(async (tools) => {
    const sent = tools.map(({ name, description, input_schema }) => ({ name, description, input_schema }));
    const { length } = JSON.stringify(sent);
    assert.ok(length <= LIMITS.definitions, `The definitions have ${length} characters`);
    for (const { id, zpl } of cases) {
      for (const tool of tools) {
        const started = performance.now();
        const content = await tool.run(ARGUMENTS[tool.name]?.(zpl) ?? { zpl });
        const ms = performance.now() - started;
        const text = content.map((part) => part.text ?? '').join('');
        assert.ok(text.length <= LIMITS.text, `${tool.name} answers ${id} with ${text.length} characters`);
        assert.ok(ms <= LIMITS.ms, `${tool.name} needs ${Math.round(ms)} ms for ${id}`);
      }
    }
  });
});
