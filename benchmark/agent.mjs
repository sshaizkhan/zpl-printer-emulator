/** Lets Claude Code work on one label in a folder of its own, and records what the report needs. */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const TOOLS = ['Edit', 'Read', 'Write'];
const SERVER_NAME = 'labels';
const COUNTS = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'];

/** A problem that is not the fault of the agent, such as a missing sign-in. The benchmark must stop. */
export class SetupError extends Error {}

/** server is the command of the MCP server as a list, or undefined for the baseline */
function argumentsFor({ model, effort, prompt, server }) {
  const servers = server ? { [SERVER_NAME]: { type: 'stdio', command: server[0], args: server.slice(1) } } : {};
  return [
    ...['-p', prompt, '--model', model, '--effort', effort],
    ...['--output-format', 'stream-json', '--verbose', '--no-session-persistence'],
    // Nothing of the person who runs it: no settings, CLAUDE.md, skills or other servers
    ...['--restricted', '--setting-sources', '', '--disable-slash-commands', '--strict-mcp-config'],
    ...['--mcp-config', JSON.stringify({ mcpServers: servers })],
    // No shell, so that the agent can only read and change the files of its folder
    ...['--tools', TOOLS.join(','), '--permission-mode', 'dontAsk'],
    ...['--allowedTools', [...TOOLS, ...(server ? [`mcp__${SERVER_NAME}`] : [])].join(',')],
  ];
}

/** The environment without keys of the API, so that the sign-in counts, and without traces of another session */
function cleanEnvironment() {
  const isKept = (name) => name === 'CLAUDE_CODE_OAUTH_TOKEN' || !/^(?:ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$)/.test(name);
  const kept = Object.entries(process.env).filter(([name]) => isKept(name));
  // All tools are in the first request. Otherwise the agent would have to search for those of the server
  return { ...Object.fromEntries(kept), ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
}

/** Throws if the session is not what the comparison needs */
function checkSession({ apiKeySource, mcp_servers: servers, tools }, server) {
  if (apiKeySource !== 'none')
    throw new SetupError(`Claude Code uses an API key (${apiKeySource}), not a subscription`);
  if (server && !servers.some(({ name, status }) => name === SERVER_NAME && status === 'connected')) {
    throw new SetupError('The MCP server has not started');
  }
  const own = tools.filter((name) => !name.startsWith(`mcp__${SERVER_NAME}__`));
  if (own.sort().join() !== TOOLS.join() || (!server && servers.length)) {
    throw new SetupError(`The agent has other tools than planned: ${tools.join(', ')}`);
  }
}

/** The tokens of all requests whose answers have arrived, for a run without a result */
function sumUsage(answers) {
  const sum = Object.fromEntries(COUNTS.map((key) => [key, 0]));
  for (const usage of answers.values()) for (const key of COUNTS) sum[key] += usage[key] ?? 0;
  return sum;
}

/**
 * Resolves to { end, seconds, tokens, answer, requests, calls, inputs, apiPrice, modelUsage, claudeCode }, see README.md. A run that fails
 * because of the agent is recorded. Everything else is a SetupError.
 *
 * claude is the command of Claude Code as a list. The label, if there is one yet, is in a new folder, which is removed at the end.
 */
export async function runAgent({ claude = ['claude'], model, effort, prompt, file, label, server, limitSeconds }) {
  const folder = mkdtempSync(path.join(tmpdir(), 'label-'));
  const target = path.join(folder, file);
  if (label !== undefined) writeFileSync(target, label);
  const answers = new Map(); // the usage of each answer by its ID, because one answer can come in several events
  const calls = [];
  const inputs = []; // what the agent passed to each of the calls, to see what has cost its tokens
  let session;
  let result;
  let errors = '';
  let isLate = false;
  try {
    const started = performance.now();
    const args = [...claude.slice(1), ...argumentsFor({ model, effort, prompt, server })];
    const child = spawn(claude[0], args, { cwd: folder, env: cleanEnvironment(), stdio: ['ignore', 'pipe', 'pipe'] });
    const closed = new Promise((resolve, reject) => {
      child.on('error', (err) => reject(new SetupError(`Claude Code does not start: ${err.message}`)));
      child.on('close', resolve);
    });
    closed.catch(() => {}); // it is awaited below
    const exited = new Promise((resolve) => child.on('exit', resolve).on('error', resolve));
    child.stderr.on('data', (chunk) => (errors += chunk));
    const timer = setTimeout(() => {
      isLate = true;
      child.kill();
    }, limitSeconds * 1000);
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        const event = JSON.parse(line);
        if (event.type === 'system' && event.subtype === 'init') {
          session = event;
          checkSession(event, server);
        } else if (event.type === 'assistant') {
          answers.set(event.message.id, event.message.usage ?? {});
          for (const { type, name, input } of event.message.content) {
            if (type !== 'tool_use') continue;
            calls.push(name);
            inputs.push(input);
          }
        } else if (event.type === 'rate_limit_event' && event.rate_limit_info?.isUsingOverage) {
          throw new SetupError('The limit of the plan is reached, and more would cost extra');
        } else if (event.type === 'result') result = event;
      }
      await closed;
    } finally {
      clearTimeout(timer);
      child.kill();
      await exited; // Windows does not remove the folder of a running program
    }
    // A refused sign-in, a limit of the plan or a failed connection. None says something about the agent
    if (result?.terminal_reason === 'api_error') throw new SetupError(`Claude Code has stopped: ${result.result}`);
    if (!session || (!result && !isLate)) throw new SetupError(`Claude Code has ended without a result. ${errors}`);

    const usage = result?.usage ?? sumUsage(answers);
    return {
      end: isLate ? 'timeout' : result.is_error ? 'error' : 'answered',
      seconds: Math.round(result && !isLate ? result.duration_ms : performance.now() - started) / 1000,
      tokens: {
        input: usage.input_tokens + usage.cache_creation_input_tokens,
        cachedInput: usage.cache_read_input_tokens,
        output: usage.output_tokens,
      },
      answer: existsSync(target) ? readFileSync(target, 'utf8') : null,
      requests: answers.size,
      calls,
      inputs,
      apiPrice: result?.total_cost_usd ?? null,
      modelUsage: result?.modelUsage ?? null,
      claudeCode: session.claude_code_version,
    };
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}
