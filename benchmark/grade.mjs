/**
 * Grades the label that an agent has left behind for a task of tasks.json. It does not know whether the agent had the
 * MCP server. It needs the packages of core/ (npm ci --prefix core).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';

const require = createRequire(new URL('../core/index.js', import.meta.url));
const { VirtualPrinter, defaults, offline, readLabel } = require('./index.js');
const { groupFields, tokenize } = require('./tokens.js');
const { PNG } = require('pngjs');

export const { version: emulator } = require('./package.json');
/** The tasks, as the name of a file in this folder. BENCHMARK_TASKS sets another one. */
export const taskFile = process.env.BENCHMARK_TASKS || 'tasks.json';
/** target: the share of the tokens and the price of the baseline that the server may need. Without it, less is enough */
export const { file, prompt, tasks, target } = JSON.parse(readFileSync(new URL(taskFile, import.meta.url), 'utf8'));

/** Checks and prints ZPL with a new printer. Resolves to { findings, errors, labels } */
async function print(zpl, paper) {
  const printer = new VirtualPrinter({ ...defaults, ...paper });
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

const compact = (text) => text.replace(/\\&|\s/g, '');

/**
 * Takes the expected texts from those that are printed. An agent can write one text with several fields, one after the
 * other. Returns { missing, rest }.
 */
function matchTexts(printed, expected) {
  const rest = printed.map(compact);
  const isTaken = rest.map((text) => !text);
  const take = (text) => {
    for (let start = 0; start < rest.length; start++) {
      let joined = '';
      for (let end = start; end < rest.length && !isTaken[end] && text.startsWith(joined + rest[end]); end++) {
        joined += rest[end];
        if (joined !== text) continue;
        isTaken.fill(true, start, end + 1);
        return true;
      }
    }
    return false;
  };
  // The longest first, so that a short text is not taken from a part of it
  const missing = [...expected].sort((a, b) => b.length - a.length).filter((text) => !take(compact(text)));
  return { missing, rest: printed.filter((_, i) => !isTaken[i]) };
}

/** The texts in a font that is less high than this, in dots */
function findSmall(zpl, least) {
  let standard = 9; // dots
  const small = [];
  for (const field of groupFields(tokenize(zpl))) {
    const heightOf = ({ parameters }) =>
      parameters
        .split(',')
        .slice(1, 3)
        .map(parseFloat)
        .find((value) => value > 0) ?? 9;
    const find = (test) => field.findLast(({ code }) => test.test(code ?? ''));
    standard = find(/^CF$/) ? heightOf(find(/^CF$/)) : standard;
    const data = find(/^F[DV]$/);
    if (!data || find(/^(?:B[^Y]|GS)$/)) continue;
    const font = find(/^A@?$/);
    if ((font ? heightOf(font) : standard) < least) small.push(data.parameters.trim());
  }
  return small;
}

/** Code 128 with brackets in its bars. The reader shows a GS1-128, which has none there, in the same way. */
function findBrackets(zpl) {
  return groupFields(tokenize(zpl)).flatMap((field) => {
    const find = (test) => field.findLast(({ code }) => test.test(code ?? ''))?.parameters.trim();
    const [command, data] = [find(/^BC$/), find(/^F[DV]$/)];
    return command !== undefined && /^\(\d{2,4}\)/.test(data ?? '') && !/^D/i.test(command.split(',')[5] ?? '')
      ? [data]
      : [];
  });
}

// What the printer ignores without a difference on the label
const FORMAL = /^(?:extra_parameters|invalid_parameter|label_length_(?:unused|late))$/;

/** What is wrong with a printed label of a description. expected: { texts, barcodes } */
async function findWrong({ fields, image }, { texts, barcodes }) {
  const problems = [];
  const found = (await readLabel(image, fields)).barcodes;
  const read = found.map(({ type, data }) => `${type} ${data}`);
  // All data must be exactly right. The reader writes the identifiers of a GS1-128 in brackets, and so do the tasks
  const sort = (list) => list.map((text) => text.replace(/^itf /, 'interleaved2of5 ')).sort();
  if (!isDeepStrictEqual(sort(read), sort(barcodes))) {
    problems.push(`The barcodes read from the image are: ${JSON.stringify(read)}, not ${JSON.stringify(barcodes)}`);
  }
  const printed = fields.filter(({ type }) => type === 'text').map(({ data }) => data);
  const { missing, rest } = matchTexts(printed, texts);
  // The data of a barcode can also be written below it as a text
  const plain = (text) => text.replace(/[^\p{L}\p{N}]/gu, '');
  const more = rest.filter((text) => !found.some(({ data }) => plain(data) === plain(text)));
  if (missing.length) problems.push(`These texts are missing: ${JSON.stringify(missing)}`);
  if (more.length) problems.push(`These texts are not in the description: ${JSON.stringify(more)}`);
  return problems;
}

/**
 * The same as grade() for what the agent has written from a description. There are many right ones. A task for several
 * labels has them as labels: [{ texts, barcodes }], in the order in which they must be printed.
 */
async function gradeNew({ paper, texts, barcodes, labels: several, leastFont }, answer) {
  const problems = [];
  const { findings } = await offline.inspect(answer, paper, { withOverlaps: true });
  for (const { severity, id, command, message } of findings) {
    if (severity === 'error' || (severity === 'warning' && !FORMAL.test(id))) {
      problems.push([severity, command, message].filter(Boolean).join(' '));
    }
  }
  const wanted = several ?? [{ texts, barcodes }];
  const { errors, labels } = await print(answer, paper);
  problems.push(...errors);
  if (labels.length !== wanted.length) problems.push(`It prints ${labels.length} labels, not ${wanted.length}`);
  else {
    for (const [i, label] of labels.entries()) {
      const found = await findWrong(label, wanted[i]);
      problems.push(...found.map((problem) => (several ? `Label ${i + 1}: ${problem}` : problem)));
    }
  }
  const plain = findBrackets(answer);
  if (plain.length)
    problems.push(`These barcodes are no GS1-128, and have the brackets in their bars: ${JSON.stringify(plain)}`);
  const small = leastFont ? findSmall(answer, leastFont) : [];
  if (small.length) problems.push(`These texts are less than ${leastFont} dots high: ${JSON.stringify(small)}`);
  return { solved: !problems.length, problems: [...new Set(problems)] };
}

const withoutLineEnds = (zpl) => zpl.replace(/\r\n/g, '\n').trimEnd();

/**
 * Resolves to { solved, problems }. problems are sentences about what is wrong. answer is the content of the file after
 * the run, or null if it is gone.
 *
 * The rest of a label is unchanged if its image is that of the solution. Below the line freeBelow of a task, there is
 * more than one good place, so only the texts and barcodes count there.
 */
export async function grade(task, answer) {
  if (answer === null) return { solved: false, problems: ['There is no label'] };
  if (task.description) return gradeNew(task, answer);
  const { label, solution, mistake, texts, barcodes, freeBelow } = task;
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
