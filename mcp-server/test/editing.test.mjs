/** Calls the tools for templates and for changing a field, which the server only has with ZPL_MCP_EDITING=true. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkable } from '../../core/designer/slots.mjs';
import { ask, withServer } from './client.mjs';

const BUILT = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const MAX_DEFINITIONS = 4200; // characters of these tools. The others have a limit of their own

const PLACEHOLDERS =
  '^XA\r\n^CI28^FX For {{name}}, é ^FS\r\n^FO20,20^A0N,40^FD{{name}}^FS\r\n^FO20,90^BY3^BCN,100^FD{{code}}^FS\r\n^XZ';
const STORED =
  '^XA^DFR:BOX.ZPL^FS^CI28\n^FO20,20^A0N,40^FN1"Name"^FS\n^FO20,90^BY3^BCN,100^FN2^FS\n^FO20,300^A0N,30^FN2^FS^XZ';
const TWO = [
  '^XA^CI28\r\n^FX é: keep this ^FS\r\n^FO50,50^A0N,30^FDSame^FS\r\n^XZ\r\n',
  '^XA\r\n^FO50,50^A0N,30^FDSame^FS\r\n^FO50,90^A0N,30^FDSame^FS\r\n^FO50,200^BCN,80^FD0042^FS\r\n^XZ\r\n',
].join('');

const toolTest = (title, use, env) =>
  test(title, { timeout: 60000 }, async () => {
    const errors = await withServer({ args: [BUILT], env: { ZPL_MCP_EDITING: 'true', ...env } }, (client) =>
      use((name, args) => ask(client, name, args), client)
    );
    assert.equal(errors, ''); // no part of a label
  });

toolTest('the tools are only offered when they are turned on, and are small', async (call, client) => {
  const { tools } = await client.listTools();
  const added = tools.slice(-4);
  assert.deepEqual(
    added.map(({ name }) => name),
    ['inspect_template', 'populate_template', 'validate_template_batch', 'patch_label_field']
  );
  assert.ok(added.every(({ annotations }) => annotations.readOnlyHint));
  const sent = added.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema }));
  const { length } = JSON.stringify(sent);
  assert.ok(length <= MAX_DEFINITIONS, `They have ${length} characters`);
  await withServer({ args: [BUILT] }, async (other) => {
    assert.equal((await other.listTools()).tools.length, tools.length - 4);
  });
  await assert.rejects(withServer({ args: [BUILT], env: { ZPL_MCP_EDITING: 'yes' } }, () => {}));
});

toolTest('the variables of both kinds of template are found at every place', async (call) => {
  const inspect = async (template) => (await call('inspect_template', { template })).result;
  const textsOf = (template, { places }) => places.map(({ start, end }) => template.slice(start, end));

  const first = await inspect(PLACEHOLDERS);
  assert.deepEqual([first.kind, first.variableCount, first.formats], ['placeholders', 2, []]);
  assert.deepEqual(textsOf(PLACEHOLDERS, first.variables[0]), ['{{name}}', '{{name}}']);
  assert.deepEqual(
    first.variables[0].places.map(({ command }) => command),
    ['^FX', '^FD']
  );

  const second = await inspect(STORED);
  assert.deepEqual([second.kind, second.formats], ['stored_format', ['R:BOX.ZPL']]);
  assert.deepEqual(
    second.variables.map(({ name, prompt, placeCount }) => [name, prompt, placeCount]),
    [
      ['^FN1', 'Name', 1],
      ['^FN2', null, 2],
    ]
  );
  assert.deepEqual(textsOf(STORED, second.variables[1]), ['^FN2', '^FN2']);

  const mixed = await inspect(STORED.replace('^FN1"Name"', '^FD{{name}}'));
  assert.equal(mixed.kind, 'mixed');
  const size = await inspect('^XA^FO{{x}},9^FDa^FS^FN7^FS^XZ');
  assert.deepEqual([size.variables[0].isParameter, size.unfilled], [true, [7]]);
  assert.equal((await inspect('^XA^FDa^FS^XZ')).kind, 'none');
  // With another prefix, the places are still those of what was sent
  const other = '^XA^CC#\x02#FD{{name}}#FS#XZ';
  assert.deepEqual(textsOf(other, (await inspect(other)).variables[0]), ['{{name}}']);
});

toolTest('values are printed as they are, and cannot start commands', async (call) => {
  const code = '00042';
  const name = 'a^XZ~JA_5E {{code}} é';
  for (const [template, values] of [
    [PLACEHOLDERS, { name, code }],
    [STORED, { '^FN1': name, '^FN2': code }],
  ]) {
    const { result, text } = await call('populate_template', { template, values });
    assert.equal(result.status, 'populated');
    assert.ok(text.endsWith(result.zpl));
    const { result: read } = await call('scan_barcodes', { zpl: result.zpl, expected: [{ data: code }] });
    assert.deepEqual([read.verdict, read.labels], ['matched', 1]);
    if (template === STORED) continue; // its fields have no place, but inspect_label lists them
    const { result: listed } = await call('inspect_label', { zpl: result.zpl });
    assert.equal(listed.fields[0].data, name);
  }

  const populate = async (template, values) => (await call('populate_template', { template, values })).result;
  const problemsOf = ({ status, zpl, problems }) => [status, zpl, problems];
  const unsafe = (name) => ['invalid', null, [{ name, problem: 'unsafe' }]];
  assert.deepEqual(problemsOf(await populate('^XA^FO{{x}},9^FDa^FS^XZ', { x: '5,7' })), unsafe('x'));
  assert.deepEqual(problemsOf(await populate('^XA^FD{{x}}^FS^XZ', { x: 'a\x03\x02' })), unsafe('x'));
  assert.deepEqual(problemsOf(await populate('^XA^FDa^F{{x}}^XZ', { x: 'S' })), unsafe(null));
  assert.equal((await populate('^XA^FO{{x}},9^FDa^FS^XZ', { x: '5' })).zpl, '^XA^FO5,9^FDa^FS^XZ');

  const missing = await populate(PLACEHOLDERS, { name: '', other: 'x' });
  assert.deepEqual(missing.problems, [
    { name: 'code', problem: 'missing' },
    { name: 'name', problem: 'empty' },
    { name: 'other', problem: 'extra' },
  ]);
  await assert.rejects(populate(PLACEHOLDERS, { name, code: 42 }), /invalid_arguments: values.code/);
});

toolTest('each row of a batch has the result of the row alone, and of the designer', async (call) => {
  const batch = async (template, rows) => (await call('validate_template_batch', { template, rows })).result;
  for (const [template, [name, code]] of [
    [PLACEHOLDERS, ['name', 'code']],
    [STORED, ['^FN1', '^FN2']],
  ]) {
    const rows = [
      { id: 'short', values: { [name]: 'Box', [code]: '00042' } },
      { id: 'long', values: { [name]: 'W'.repeat(60), [code]: '00042' } },
      { id: 'missing', values: { [name]: 'Box' } },
      { id: 'delimiter', values: { [name]: 'a^XZ~', [code]: '00042' } },
      { id: 'empty', values: { [name]: 'Box', [code]: '' } },
    ];
    const { result, text } = await call('validate_template_batch', { template, rows });
    assert.deepEqual([result.rowCount, result.notChecked], [5, 0]);
    assert.deepEqual(
      result.rows.map(({ row, id }) => [row, id]),
      rows.map(({ id }, i) => [i + 1, id])
    );
    const [short, long, missing, delimiter, empty] = result.rows;
    assert.deepEqual([short.verdict, missing.verdict, delimiter.verdict], ['clean', 'invalid', 'clean']);
    assert.deepEqual(missing.problems, [{ name: code, problem: 'missing' }]);
    assert.equal(long.findings[0].id, 'cut_off');
    assert.match(template.slice(long.findings[0].start, long.findings[0].end), /\^FO20,20\^A0N,40/);
    assert.deepEqual(empty.problems, [{ name: code, problem: 'empty' }]);
    assert.notEqual(empty.verdict, 'clean');
    assert.match(text, /^5 of 5 rows checked: 2 clean/);
    assert.match(text, /\nRow 2 "long", warnings: cut_off at \d+: /);
    assert.ok(text.length <= 1000);

    for (const [i, row] of rows.entries()) {
      const [alone] = (await batch(template, [row])).rows;
      assert.deepEqual({ ...alone, row: i + 1 }, result.rows[i]);
      if (alone.verdict === 'invalid') continue;
      const { text: zpl } = checkable(template, row.values);
      const { result: single } = await call('validate_label', { zpl });
      assert.deepEqual([single.verdict, single.counts], [alone.verdict, alone.counts], row.id);
    }
  }
});

toolTest('a batch tells what is missing in the printer, and what was not read', async (call) => {
  const check = async (template, values) =>
    (await call('validate_template_batch', { template, rows: [{ values }] })).result.rows[0];
  const recall = await check('^XA^XFR:NONE.ZPL^FS^FN1^FD{{x}}^FS^XZ', { x: 'a' });
  assert.deepEqual([recall.verdict, recall.findings[0].id, recall.id], ['errors', 'format_missing', null]);
  const graphic = await check('^XA^FO9,9^XGR:NONE.GRF^FS^FO9,90^FD{{x}}^FS^XZ', { x: 'a' });
  assert.equal(graphic.findings[0].id, 'graphic_missing');
  const unread = await check('^XA^FO50,50^B4N,20^FD{{x}}^FS^XZ', { x: '123456' });
  assert.deepEqual(
    [unread.verdict, unread.skipped.map(({ check: name, reason }) => [name, reason])],
    ['incomplete', [['scan', 'unsupported']]]
  );
});

toolTest(
  'a batch that takes too long tells how many rows are left',
  async (call) => {
    const rows = Array.from({ length: 100 }, () => ({ values: { name: 'Box', code: '00042' } }));
    const { result, text } = await call('validate_template_batch', { template: PLACEHOLDERS, rows });
    assert.ok(result.notChecked > 0);
    assert.equal(result.rows.length, 100 - result.notChecked);
    assert.match(text, /There was no time for the last \d+/);
    const tooMany = { template: PLACEHOLDERS, rows: [...rows, rows[0]] };
    await assert.rejects(call('validate_template_batch', tooMany), /invalid_arguments/);
  },
  { ZPL_MCP_TIMEOUT_MS: '4000' }
);

toolTest(
  'a row above a limit has the reason, and the others are checked',
  async (call) => {
    const rows = ['x'.repeat(3000), 'a'].map((x) => ({ values: { x } }));
    const { result } = await call('validate_template_batch', {
      template: '^XA^FO9,9^FD{{x}}^FS^FO9,90^FD{{x}}^FS^XZ',
      rows,
    });
    assert.deepEqual(
      result.rows.map(({ verdict }) => verdict),
      ['failed', 'clean']
    );
    assert.match(result.rows[0].message, /ZPL_MCP_MAX_EXPANDED_BYTES/);
  },
  { ZPL_MCP_MAX_EXPANDED_BYTES: '5000' }
);

toolTest('the second of two identical texts is moved, and everything else stays', async (call) => {
  const { result: listed, text: about } = await call('inspect_label', { zpl: TWO, label: 2 });
  const { revision } = listed;
  assert.match(about, new RegExp(`Revision ${revision}`));
  const { result, text } = await call('patch_label_field', { zpl: TWO, ref: '2.2', revision, y: 140 });
  const { edit, zpl, check } = result;
  assert.equal(result.status, 'patched');
  assert.deepEqual([edit.oldText, edit.newText], ['^FO50,90', '^FO50,140']);
  assert.equal(edit.start, TWO.indexOf('^FO50,90'));
  assert.deepEqual(
    Buffer.from(zpl),
    Buffer.concat([TWO.slice(0, edit.start), edit.newText, TWO.slice(edit.end)].map((part) => Buffer.from(part)))
  );
  assert.deepEqual([check.verdict, check.barcodes], ['clean', { lost: [], added: [], read: 1 }]);
  assert.match(text, /replace offsets \d+-\d+\. Nothing was saved\.\nOld: "\^FO50,90"\nNew: "\^FO50,140"/);

  const { result: drawn } = await call('compare_labels', { zpl, referenceZpl: TWO, label: 1 });
  assert.equal(drawn.verdict, 'match');
  const { result: moved } = await call('compare_labels', { zpl, referenceZpl: TWO, label: 2 });
  assert.deepEqual([moved.status, moved.verdict], ['rendered', 'different']);

  const { result: old } = await call('patch_label_field', { zpl, ref: '2.2', revision, y: 150 });
  assert.deepEqual([old.status, old.reason, old.zpl, old.edit], ['refused', 'stale_revision', null, null]);
  assert.match(old.message, /Call inspect_label again/);
  const { result: next } = await call('patch_label_field', { zpl, ref: '2.2', revision: result.revision, y: 150 });
  assert.equal(next.status, 'patched');
});

toolTest('data is changed without starting commands, and barcodes are compared', async (call) => {
  const { revision } = (await call('inspect_label', { zpl: TWO, label: 2 })).result;
  const patch = async (args) => (await call('patch_label_field', { zpl: TWO, revision, ...args })).result;
  const data = 'a^XZ~JA_5E \\& é';
  const { zpl, edit, check } = await patch({ ref: '2.1', data });
  assert.equal(edit.oldText, '^FDSame');
  assert.equal(check.verdict, 'clean');
  const { result: listed } = await call('inspect_label', { zpl, label: 2 });
  assert.deepEqual(
    listed.fields.map((field) => field.data),
    [data, 'Same', '0042']
  );
  const both = await patch({ ref: '2.3', x: 60, data: '0099' });
  assert.equal(both.edit.newText, '^FO60,200^BCN,80^FD0099');
  assert.deepEqual(both.check.barcodes, {
    lost: [{ type: 'code128', data: '0042' }],
    added: [{ type: 'code128', data: '0099' }],
    read: 1,
  });
  const outside = await patch({ ref: '2.3', x: 780 });
  assert.equal(outside.check.verdict, 'warnings');
  assert.equal(outside.check.findings[0].id, 'cut_off');
  assert.equal(outside.check.barcodes.lost.length, 1);
});

toolTest('a field that is not certain or not alone is refused', async (call) => {
  const patch = async (zpl, args, ref = '1.1') => {
    const { revision } = (await call('inspect_label', { zpl })).result;
    const { status, reason } = (await call('patch_label_field', { zpl, ref, revision, ...args })).result;
    return status === 'patched' ? status : reason;
  };
  const stored = '^XA^DFR:A^FS^FO9,9^FN1^FS^XZ^XA^XFR:A^FS^FN1^FDa^FS^XZ';
  assert.equal(await patch(stored, { x: 1 }), 'not_located');
  assert.equal(await patch('^XA^FO9,9^FDa^FS^XZ', { x: 1 }, '1.2'), 'field_not_found');
  assert.equal(await patch('^XA^FDa^FS^XZ', { x: 1 }), 'unsupported'); // it has no position
  assert.equal(await patch('^XA^CC#\n#FO9,9#FDa#FS#XZ', { x: 1 }), 'unsupported');
  assert.equal(await patch('^XA^FO9,9^GB9,9^FS^XZ', { data: 'a' }), 'unsupported');
  assert.equal(await patch('^XA^FO9,9^SN1,1,Y^FS^XZ', { data: '2' }), 'unsupported');
  assert.equal(await patch('^XA^FO9,9^FDa^FS^XZ', { data: 'é' }), 'not_exact'); // there is no ^CI28
  assert.equal(await patch('^XA^FT9,90^FDa^FS^FT^FDb^FS^XZ', { x: 20 }), 'changes_others');
  // Lengths are written in the unit that counts there
  assert.equal(await patch('^XA^MUM^FO2,3^GB9,9^FS^XZ', { x: 40 }), 'patched');
  await assert.rejects(call('patch_label_field', { zpl: TWO, ref: '2.2', revision: '' }), /Give x, y or data/);
});

toolTest(
  'values are printed as they are in barcodes with codes, and a changed Data Matrix can have codes',
  async (call) => {
    const label = (field) => `^XA^FO50,50${field}^FS^XZ`;
    for (const [field, n, data] of [
      ['^BXN,5,200,,,,_^FD{{n}}', 'A_1B', '^FDA__1B'],
      ['^BY2^BCN,80^FD>;{{n}}', '12345', '^FD>;1234>65'],
    ]) {
      const { result } = await call('populate_template', { template: label(field), values: { n } });
      assert.deepEqual([result.status, result.zpl], ['populated', label(field.replace(/\^FD.*/, data))]);
    }
    const zpl = label('^BXN,5,200,,,,_^FDABC');
    const { revision } = (await call('inspect_label', { zpl })).result;
    const { result } = await call('patch_label_field', { zpl, ref: '1.1', revision, data: '_1010123' });
    assert.deepEqual([result.status, result.edit.newText], ['patched', '^FD_1010123']);
  }
);
