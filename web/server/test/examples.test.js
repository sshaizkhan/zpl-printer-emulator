const test = require('node:test');
const assert = require('node:assert');
const defaults = require('../../../core/defaults');
const { HostedPrinter } = require('../hosted-printer');

// The examples of the web app must match what the printer does
test('every example works', async (t) => {
  const { EXAMPLES } = await import('../../client/src/examples/index.js');
  const { findPart, replyLines } = await import('../../client/src/examples/reply.js');

  for (const { id, zpl, parts, paper, printsLabels, steps } of EXAMPLES) {
    await t.test(id, async () => {
      const printer = new HostedPrinter({ ...defaults, id: '1', name: 'Test', port: '9100' }, {});
      const notifications = [];
      printer.on('message', (name, { text }) => name === 'notification' && notifications.push(text));

      if (paper) await printer.configure(paper);
      let reply = '';
      let sent = 0;
      for (const { say, set, send, labels = 1, point = [] } of steps) {
        if (set) await printer.configure(set);
        if (send) reply = await printer.print(send);
        sent += printsLabels ? (send ? labels : 0) : (send?.match(/\^FD[A-Z]/g)?.length ?? 0);
        for (const key of point) {
          assert.ok(parts[key], `"${say}" points at ${key}, which does not exist`);
          const { at } = parts[key];
          if (!at || printsLabels || (send && !reply)) continue; // a part of the command, or a command without a reply
          const found = replyLines(reply).some((line, i) => findPart(line, i, at));
          assert.ok(found, `"${say}" points at ${key}, which is not in the reply: ${reply}`);
        }
      }
      await printer.virtual.printing;
      assert.strictEqual(printer.printStatus.waiting, 0);
      if (id !== 'cancel-all') assert.strictEqual(printer.labels.length, sent);
      await printer.print(zpl);

      const problems = notifications.filter((text) => /ignored|error/i.test(text));
      assert.deepStrictEqual(problems, []);
    });
  }
});
