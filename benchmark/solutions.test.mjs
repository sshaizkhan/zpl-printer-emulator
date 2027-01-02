/** Grades the solutions of all descriptions, which takes minutes. It is apart from benchmark.test.mjs for that. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';

const folder = new URL('.', import.meta.url);
const all = readdirSync(folder)
  .filter((name) => name.endsWith('-tasks.json'))
  .flatMap((name) => JSON.parse(readFileSync(new URL(name, folder), 'utf8')).tasks)
  .filter(({ description }) => description);

test('the solution of every description is solved', async () => {
  assert.ok(all.length >= 50);
  for (const { description, texts = [] } of all)
    for (const text of texts) assert.ok(description.includes(`"${text}"`), text);

  const waiting = [...all].sort((a, b) => b.solution.length - a.solution.length); // the longest first
  const gradeSome = async () => {
    const worker = new Worker(new URL('grade-worker.mjs', import.meta.url));
    try {
      for (let task = waiting.shift(); task; task = waiting.shift()) {
        worker.postMessage(task);
        const [result] = await once(worker, 'message');
        assert.deepEqual(result, { solved: true, problems: [] }, task.id);
      }
    } finally {
      await worker.terminate();
    }
  };
  await Promise.all(Array.from({ length: Math.min(cpus().length, 4) }, gradeSome));
});
