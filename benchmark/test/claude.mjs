/**
 * Stands in for Claude Code in run.test.mjs. SCRIPT is JSON: { events, file, wait }. It writes the events, file as the
 * label, and its arguments, folder and environment to the file LOG.
 */
import { appendFileSync, readdirSync, writeFileSync } from 'node:fs';

const { events, file, wait = 0 } = JSON.parse(process.env.SCRIPT);
const { env } = process;
appendFileSync(process.env.LOG, `${JSON.stringify({ args: process.argv.slice(2), files: readdirSync('.'), env })}\n`);
if (file !== undefined) writeFileSync('label.zpl', file);
// What Claude Code tells at the start follows from its arguments
const { mcpServers } = JSON.parse(process.argv[process.argv.indexOf('--mcp-config') + 1]);
const names = Object.keys(mcpServers);
const init = {
  type: 'system',
  subtype: 'init',
  apiKeySource: 'none',
  claude_code_version: '0.0.0',
  tools: ['Edit', 'Read', 'Write', ...names.map((name) => `mcp__${name}__validate_label`)],
  mcp_servers: names.map((name) => ({ name, status: 'connected' })),
};
for (const event of events) {
  console.log(JSON.stringify(event === 'init' ? init : event.type === 'init' ? { ...init, ...event.changes } : event));
}
setTimeout(() => {}, wait);
