/** Lets a model work on one label, and records what the report needs. The label is only in memory. */
const MAX_TOKENS = 16000; // of one answer of the model
const EDITOR = { type: 'text_editor_20250728', name: 'str_replace_based_edit_tool' };

// Dollars for a million tokens: input, written to the cache, read from it, and output.
// From https://platform.claude.com/docs/en/about-claude/pricing in December 2026
const PRICES = {
  'claude-opus-5-6': { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
  'claude-sonnet-5-6': { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
};

export function findPrices(model) {
  if (!Object.hasOwn(PRICES, model)) {
    throw new Error(
      `No prices are known for ${model}, only for ${Object.keys(PRICES).join(', ')}. Add them to agent.mjs`
    );
  }
  return PRICES[model];
}

/** The dollars for tokens, as { input, cacheWrite, cacheRead, output } */
export const costOf = (prices, tokens) =>
  Object.keys(prices).reduce((sum, key) => sum + (prices[key] * tokens[key]) / 1e6, 0);

/** The text editor that both sides have, for a folder with one file. Returns a function that runs its commands. */
export function createEditor(files) {
  const read = (path) => {
    if (!files.has(path)) throw new Error(`There is no file ${path}. The only file is ${[...files.keys()].join(', ')}`);
    return files.get(path);
  };
  const commands = {
    view({ path, view_range: [first, last] = [1, -1] }) {
      if (path === '') return [...files.keys()].join('\n');
      const lines = read(path)
        .split('\n')
        .map((line, i) => `${i + 1}\t${line}`);
      return lines.slice(first - 1, last === -1 ? undefined : last).join('\n');
    },
    create({ path, file_text: text }) {
      if (typeof text !== 'string') throw new Error('file_text is missing');
      files.set(path, text);
      return 'The file is written';
    },
    str_replace({ path, old_str: before, new_str: after = '' }) {
      if (typeof before !== 'string' || !before) throw new Error('old_str is missing');
      const parts = read(path).split(before);
      if (parts.length !== 2)
        throw new Error(`old_str is in the file ${parts.length - 1} times, and must be there once`);
      files.set(path, parts.join(after));
      return 'The file is changed';
    },
    insert({ path, insert_line: line, insert_text: text }) {
      const lines = read(path).split('\n');
      if (!Number.isInteger(line) || line < 0 || line > lines.length) throw new Error('There is no such line');
      if (typeof text !== 'string') throw new Error('insert_text is missing');
      lines.splice(line, 0, text.replace(/\n$/, ''));
      files.set(path, lines.join('\n'));
      return 'The file is changed';
    },
  };
  return ({ command, path, ...input }) => {
    if (!Object.hasOwn(commands, command)) throw new Error(`There is no command ${command}`);
    // Agents like to start with a folder, such as /repo/label.zpl or ./label.zpl. There is only one
    const name = String(path ?? '')
      .split('/')
      .pop();
    return commands[command]({ ...input, path: files.has(name) ? name : command === 'view' ? '' : name });
  };
}

/**
 * Resolves to { end, seconds, tokens, answer, cost, requests, calls }, see README.md. It does not throw when the run
 * fails, because that counts too.
 *
 * messages is that of the client of the Anthropic SDK. tools are those of the MCP server, as mcpTools() of the SDK makes
 * them, and none for the baseline. The model has no others but the editor. There are no fallbacks to another model,
 * because the report is about this one.
 */
export async function runAgent({ messages, model, effort, prompt, file, label, tools = [], limitSeconds }) {
  const files = new Map([[file, label]]);
  const edit = createEditor(files);
  const prices = findPrices(model);
  const used = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
  const calls = [];
  let requests = 0;

  const call = async ({ id, name, input }) => {
    calls.push(name);
    const result = { type: 'tool_result', tool_use_id: id };
    try {
      const tool = tools.find((each) => each.name === name);
      if (!tool && name !== EDITOR.name) throw new Error(`There is no tool ${name}`);
      return { ...result, content: tool ? await tool.run(input) : edit(input) };
    } catch (err) {
      return { ...result, content: err.content ?? err.message, is_error: true }; // a ToolError of the SDK has content
    }
  };

  const conversation = [{ role: 'user', content: prompt }];
  const work = async (signal) => {
    for (;;) {
      const response = await messages.create(
        {
          model,
          max_tokens: MAX_TOKENS,
          output_config: { effort },
          cache_control: { type: 'ephemeral' },
          tools: [EDITOR, ...tools.map(({ name, description, input_schema }) => ({ name, description, input_schema }))],
          messages: conversation,
        },
        { signal }
      );
      requests++;
      const { usage, content, stop_reason: reason } = response;
      used.input += usage.input_tokens;
      used.cacheWrite += usage.cache_creation_input_tokens ?? 0;
      used.cacheRead += usage.cache_read_input_tokens ?? 0;
      used.output += usage.output_tokens;
      if (reason === 'end_turn') return 'answered';
      if (reason !== 'tool_use') throw new Error(`The model has stopped: ${reason}`);
      conversation.push({ role: 'assistant', content });
      const results = [];
      for (const block of content) if (block.type === 'tool_use') results.push(await call(block));
      signal.throwIfAborted();
      conversation.push({ role: 'user', content: results });
    }
  };

  const started = performance.now();
  const signal = AbortSignal.timeout(limitSeconds * 1000);
  let error;
  const end = await work(signal).catch((err) => {
    error = err.message;
    return signal.aborted ? 'timeout' : 'error';
  });
  const seconds = Math.round(performance.now() - started) / 1000;
  return {
    end,
    ...(error && { error }),
    seconds,
    tokens: { input: used.input + used.cacheWrite, cachedInput: used.cacheRead, output: used.output },
    answer: files.get(file) ?? null,
    cost: costOf(prices, used),
    requests,
    calls,
  };
}
