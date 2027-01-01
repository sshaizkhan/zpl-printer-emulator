/**
 * Asks the MCP server about a shipping label whose barcode is cut off, and about the corrected one, as an agent does.
 * It uses no model, no network and no packages. Usage, with the command that starts the server:
 *
 *   node demo.mjs node /path/to/zpl-printer-emulator/mcp-server/dist/index.js
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const BARCODE = { type: 'code128', data: '0012345678' };
const TIMEOUT_MS = 30000;

const command = process.argv.slice(2);
if (!command.length) {
  console.error('Add the command that starts the server, such as: node demo.mjs node mcp-server/dist/index.js');
  process.exit(1);
}
const read = (name) => readFileSync(new URL(`labels/${name}.zpl`, import.meta.url), 'utf8');

const server = spawn(command[0], command.slice(1), {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, ZPL_MCP_ALL_TOOLS: 'true' },
});
const waiting = new Map();
function fail(message) {
  console.error(message);
  server.kill();
  process.exit(1);
}
const timer = setTimeout(() => fail('The server has not answered in time'), TIMEOUT_MS);
server.on('error', ({ message }) => fail(`The server was not started: ${message}`));
server.on('exit', (code) => waiting.size && fail(`The server has ended with code ${code}`));
server.stdin.on('error', () => {}); // the event above tells it
createInterface({ input: server.stdout }).on('line', (line) => {
  const { id, result, error } = JSON.parse(line);
  if (error) fail(`The server has refused the request: ${error.message}`);
  waiting.get(id)?.(result);
  waiting.delete(id);
});

const send = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
let lastId = 0;
function request(method, params) {
  return new Promise((resolve) => {
    waiting.set(++lastId, resolve);
    send({ id: lastId, method, params });
  });
}
async function call(name, args) {
  const { isError, content, structuredContent } = await request('tools/call', { name, arguments: args });
  if (isError) fail(`${name}: ${content[0].text}`);
  return structuredContent;
}

const { serverInfo } = await request('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'zpl-printer-demo', version: '1.0.0' },
});
send({ method: 'notifications/initialized' });
console.log(`${serverInfo.name} ${serverInfo.version}`);

const results = {};
for (const name of ['before', 'after']) {
  const zpl = read(name);
  const { verdict, findings } = await call('validate_label', { zpl });
  const scan = await call('scan_barcodes', { zpl, expected: [BARCODE] });
  results[name] = [verdict, scan.verdict];
  console.log(`\n${name}.zpl`);
  console.log(`  validate_label: ${verdict}`);
  for (const { id, line, message } of findings) console.log(`    line ${line}: ${message} (${id})`);
  console.log(`  scan_barcodes: ${scan.verdict}, ${BARCODE.data} is ${scan.expected[0].result}`);
}

clearTimeout(timer);
server.stdin.end();
const isAsExpected = JSON.stringify(results) === '{"before":["warnings","failed"],"after":["clean","matched"]}';
console.log(isAsExpected ? '\nThe demo works' : '\nThese are not the expected results');
process.exitCode = isAsExpected ? 0 : 1;
