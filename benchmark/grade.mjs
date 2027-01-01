/**
 * Grades the label that an agent has left behind for a task of tasks.json. It does not know whether the agent had the
 * MCP server. It needs the packages of core/ (npm ci --prefix core).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';

const require = createRequire(new URL('../core/index.js', import.meta.url));
const { VirtualPrinter, defaults, readLabel } = require('./index.js');
const { PNG } = require('pngjs');

export const { version: emulator } = require('./package.json');
/** The tasks, as the name of a file in this folder. BENCHMARK_TASKS sets another one. */
export const taskFile = process.env.BENCHMARK_TASKS || 'tasks.json';
export const { file, prompt, tasks } = JSON.parse(readFileSync(new URL(taskFile, import.meta.url), 'utf8'));

/** Checks and prints ZPL with a new printer. Resolves to { findings, errors, labels } */
async function print(zpl) {
  const printer = new VirtualPrinter({ ...defaults });
  const labels = [];
  const errors = [];
  printer.on('label', (label) => labels.push(label));
  printer.on('render-error', ({ message }) => errors.push(message));
  try {
    const findings = (await printer.check(zpl))
      .filter(({ severity }) => severity !== 'info')
      .map(({ severity, command, message }) => [severity, command, message].filter(Boolean).join(' '));
    await printer.receive(zpl);
    printer.update();
    await printer.printing;
    return { findings, errors, labels };
  } finally {
    printer.remove();
  }
}

/** How many dots differ above a line, or null if the images have different sizes */
function countChanges(image, other, end = Infinity) {
  const [now, before] = [image, other].map((data) => PNG.sync.read(Buffer.from(data)));
  if (now.width !== before.width || now.height !== before.height) return null;
  let dots = 0;
  const last = Math.min(end, now.height) * now.width * 4;
  for (let i = 0; i < last; i += 4) if (now.data[i] !== before.data[i]) dots++;
  return dots;
}

const solutions = new Map(); // the image of each solution, which many runs are compared with
async function printSolution(solution) {
  if (!solutions.has(solution)) solutions.set(solution, (await print(solution)).labels[0].image);
  return solutions.get(solution);
}

const withoutLineEnds = (zpl) => zpl.replace(/\r\n/g, '\n').trimEnd();

/**
 * Resolves to { solved, problems }. problems are sentences about what is wrong. answer is the content of the file after
 * the run, or null if it is gone.
 *
 * The rest of a label is unchanged if its image is that of the solution. Below the line freeBelow of a task, there is
 * more than one good place, so only the texts and barcodes count there.
 */
export async function grade({ label, solution, mistake, texts, barcodes, freeBelow }, answer) {
  if (answer === null) return { solved: false, problems: ['There is no label'] };
  const problems = [];
  if (mistake === null && withoutLineEnds(answer) !== withoutLineEnds(label)) {
    problems.push('The label was right, and has been changed');
  }
  const { findings, errors, labels } = await print(answer);
  problems.push(...new Set([...findings, ...errors]));
  if (labels.length !== 1) {
    problems.push(`It prints ${labels.length} labels, not 1`);
    return { solved: false, problems };
  }

  const [{ fields, image }] = labels;
  const expect = (what, actual, expected) => {
    const [found, wanted] = [actual, expected].map((list) => [...list].sort());
    if (isDeepStrictEqual(found, wanted)) return;
    problems.push(`${what}: ${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`);
  };
  const printed = fields.filter(({ type }) => type === 'text').map(({ data }) => data);
  expect('The texts are', printed, texts);
  const read = (await readLabel(image, fields)).barcodes.map(({ type, data }) => `${type} ${data}`);
  expect('The barcodes read from the image are', read, barcodes);

  const changes = countChanges(image, await printSolution(solution), freeBelow);
  if (changes === null) problems.push('The label has another size');
  else if (changes) problems.push(`${changes} dots differ where nothing should change`);
  return { solved: !problems.length, problems };
}
