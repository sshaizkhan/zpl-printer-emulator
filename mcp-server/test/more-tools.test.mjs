/** Calls inspect_label, get_command_reference and compare_labels of the built server. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import core from '../../core/index.js';
import { ask, withServer } from './client.mjs';

const { describeCommands, offline } = core;
const BUILT = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const readFixture = (name) => JSON.parse(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8'));
const { cases } = readFixture('tools.json');
const comparison = readFixture('compare.json');
const TWINS = '^XA\n^FO50,50^A0N,30^FDSame^FS\n^FT50,190^A0R,30^FDSame^FS\n^FO300,50^BCN,80^FD0042^FS\n^XZ';

const toolTest = (title, use, env) =>
  test(title, { timeout: 60000 }, () =>
    withServer({ args: [BUILT], env }, (client) => use((name, args) => ask(client, name, args)))
  );

toolTest('the fields of the fixtures are those of the core, and their sources have their data', async (call) => {
  for (const { id, zpl } of cases) {
    const { labels } = await offline.listLabels(zpl);
    for (const [i, job] of labels.entries()) {
      const { label } = await offline.printLabel(job);
      const { result } = await call('inspect_label', { zpl, label: i + 1 });
      assert.deepEqual(
        [result.status, result.labels, result.fieldCount],
        ['listed', labels.length, result.fields.length]
      );
      const seen = result.fields.filter(({ data }) => data);
      assert.deepEqual(
        seen.map(({ type, data, position: { x, y } }) => ({ type, data, x, y })),
        label.fields,
        id
      );
      result.fields.forEach(({ ref }, index) => assert.equal(ref, `${i + 1}.${index + 1}`));
      for (const { source, position } of result.fields) {
        if (source) assert.ok(zpl.slice(source.start, source.end).includes(position.command), id);
        else assert.ok(result.unlocated, id);
      }
    }
  }
});

toolTest('the second of two identical texts is found, and the command that places it', async (call) => {
  const { result, text } = await call('inspect_label', { zpl: TWINS });
  const [first, second] = result.fields.filter(({ data }) => data === 'Same');
  const { start, end, line, column } = second.source;
  assert.equal(TWINS.slice(start, end), '^FT50,190^A0R,30^FDSame^FS');
  assert.deepEqual([line, column, second.ref], [3, 1, '1.2']);
  assert.deepEqual(second.position, { x: 50, y: 190, basis: 'given', command: '^FT' });
  assert.deepEqual([first.orientation, second.orientation], ['N', 'R']);
  assert.match(
    text,
    /^Label 1 of 1: 3 fields\. Revision [\da-f]{16}\.\n1\.1 text "Same" at 50,50 \(\^FO\), offsets 4-29\n/
  );

  const { result: help } = await call('get_command_reference', { names: [second.position.command] });
  const [{ name, parameters }] = help.commands;
  assert.deepEqual([help.commands.length, name], [1, '^FT']);
  assert.deepEqual(parameters, describeCommands().find((command) => command.name === '^FT').parameters);
});

toolTest('a position tells where it comes from, and what moves it', async (call) => {
  const inspect = async (zpl, label) => (await call('inspect_label', { zpl, label })).result.fields;
  const given = { basis: 'given', command: '^FO' };
  // Settings of an earlier label count, and lengths are in dots
  const moved = await inspect('^XA^LH10,20^FWR,1^POI^XZ^XA^LS5^LT7^PMY^FO1,2^FDx^FS^MUM^FO2,3,0^GB9,9^FS^XZ');
  assert.deepEqual(moved[0].position, { x: 1, y: 2, ...given });
  assert.deepEqual(moved[0].offset, { x: 5, y: 27 });
  assert.equal(moved[0].orientation, 'R');
  assert.deepEqual(moved[0].transforms, ['label_inverted', 'label_mirrored', 'right_justified']);
  assert.deepEqual(moved[1].position, { x: 16, y: 24, ...given });
  assert.deepEqual([moved[1].type, moved[1].data, moved[1].orientation], ['box', null, null]);
  assert.deepEqual(moved[1].transforms, ['label_inverted', 'label_mirrored']);
  assert.deepEqual((await inspect('^XA^JMB^FO1,2^FDx^FS^XZ'))[0].transforms, ['label_doubled']);

  const open = '^FT50,90^A0N,30^FDone^FS^FT^A0N,30^FDtwo^FS^XZ';
  const [, next] = await inspect(`^XA${open}`);
  assert.equal(next.position.basis, 'computed');
  assert.ok(next.position.x > 50);
  // What the clock prints decides where the next field is
  const [, , unknown] = await inspect(`^XA^FO9,9^FC%^FD%H^FS${open}`);
  assert.deepEqual(unknown.position, { x: null, y: null, basis: 'unknown', command: '^FT' });
  const [without] = await inspect('^XA^FDx^FS^XZ');
  assert.deepEqual(without.position, { x: 0, y: 0, basis: 'default', command: null });
});

toolTest('a field only has a source that is certain', async (call) => {
  const inspect = async (zpl, label) => (await call('inspect_label', { zpl, label })).result;
  const textsOf = (zpl, { fields }) => fields.map(({ source }) => source && zpl.slice(source.start, source.end));

  const format = '^XA^DFE:A.ZPL^FS^FO1,1^FN1^FS^FO9,9^FDfixed^FS^XZ^XA^XFE:A.ZPL^FS^FN1^FDvalue^FS^XZ';
  const recalled = await inspect(format);
  assert.deepEqual([recalled.labels, recalled.unlocated], [1, 'stored_format']);
  assert.deepEqual(
    recalled.fields.map(({ data, source }) => [data, source]),
    [
      ['value', null],
      ['fixed', null],
    ]
  );
  assert.equal((await inspect('^XA^FO1,1^FN1^FS^FN1^FDb^FS^XZ')).unlocated, 'numbered_field');

  const prefixes = '^XA^CC!!FO1,1!FDé!FS!XZ\r\n!XA!FO3,3!FDc!FS!XZ';
  const changed = await inspect(prefixes, 2);
  assert.deepEqual(textsOf(prefixes, changed), ['!FO3,3!FDc!FS']);
  assert.equal(changed.fields[0].source.line, 2);

  const cancelled = '^XA^FO1,1^FDa^FS^XZ~JA^XA^FO1,1^FDb^FS^XZ';
  assert.deepEqual(textsOf(cancelled, await inspect(cancelled)), ['^FO1,1^FDb^FS']);
});

toolTest('many fields come in parts, and a missing label is told', async (call) => {
  const zpl = `^XA${Array.from({ length: 130 }, (_, i) => `^FO1,${i}^FDt${i}^FS`).join('')}^XZ`;
  const { result, text } = await call('inspect_label', { zpl });
  assert.deepEqual([result.fields.length, result.fieldCount], [100, 130]);
  assert.match(text, /\n110 more are not in this text\.$/);
  const { result: rest } = await call('inspect_label', { zpl, first: 101 });
  assert.deepEqual([rest.fields.length, rest.fields[0].ref, rest.fields[0].data], [30, '1.101', 't100']);

  const { result: none } = await call('inspect_label', { zpl, label: 2 });
  assert.deepEqual([none.status, none.fields], ['label_not_found', []]);
  const { result: empty } = await call('inspect_label', { zpl: '^XA^PW400^XZ' });
  assert.equal(empty.status, 'nothing_to_print');
});

toolTest('the reference has what the core knows about each command', async (call) => {
  const all = describeCommands();
  for (let i = 0; i < all.length; i += 10) {
    const part = all.slice(i, i + 10);
    const { result } = await call('get_command_reference', { names: part.map(({ name }) => name) });
    assert.deepEqual(
      result.commands.map(({ name, label, parameters }) => ({ name, label, parameters })),
      part
    );
  }
});

toolTest('commands are found by name and by words', async (call) => {
  const look = async (args) => (await call('get_command_reference', args)).result;
  const namesOf = ({ commands }) => commands.map(({ name }) => name);
  assert.deepEqual(namesOf(await look({ names: ['bq', '^FO50,50', '^A0N,30', '^fo'] })), ['^BQ', '^FO', '^A']);
  assert.deepEqual(namesOf(await look({ names: ['PS'] })), ['~PS']);
  assert.deepEqual(namesOf(await look({ names: ['CC'] })), ['^CC', '~CC']);

  const { result, text } = await call('get_command_reference', { names: ['^QQ', '^CV', '^BD'] });
  assert.deepEqual(result.unknown, ['^QQ']);
  assert.match(text, /There is no command "\^QQ"\./);
  const [maxicode, check] = ['^BD', '^CV'].map((name) => result.commands.find((command) => command.name === name));
  assert.deepEqual([check.emulated, check.example], [false, null]);
  assert.match(maxicode.limit, /mode 4/);
  assert.match(maxicode.example, /\^BD4/);

  const found = await look({ search: 'QR code' });
  assert.deepEqual(found.matches, [{ name: '^BQ', label: 'QR code' }]);
  const many = await look({ search: 'the' });
  assert.ok(many.matches.length === 20 && many.matchCount > 20);
  await assert.rejects(look({}), /invalid_arguments: Give names or search/);
  await assert.rejects(look({ names: Array(11).fill('^FO') }), /invalid_arguments: names/);
});

toolTest('a comparison has the results of the fixtures, like the HTTP API', async (call) => {
  const { paper, zpl, cases: compared, refused } = comparison;
  for (const { id, reference, tolerance, result: expected } of compared) {
    const args = { zpl, paper, referencePng: reference, tolerance };
    const { result, png } = await call('compare_labels', args);
    const isSameSize = expected.differentPixels !== null;
    assert.equal(result.verdict, isSameSize ? (expected.match ? 'match' : 'different') : 'size_mismatch', id);
    assert.deepEqual(
      {
        match: result.verdict === 'match',
        size: `${result.width}x${result.height}`,
        expectedSize: `${result.reference.width}x${result.reference.height}`,
        differentPixels: result.differentPixels,
        differentPercent: result.differentPercent,
      },
      expected,
      id
    );
    assert.equal(png, undefined);
    const { png: diff } = await call('compare_labels', { ...args, includeDiff: true });
    assert.equal(!!diff, !!expected.differentPixels, id);
  }
  for (const { id, reference, tolerance } of refused) {
    await assert.rejects(call('compare_labels', { zpl, paper, referencePng: reference, tolerance }), /invalid_arg/, id);
  }
});

toolTest('other ZPL is a reference too', async (call) => {
  const compare = async (zpl, referenceZpl, others) =>
    (await call('compare_labels', { zpl, referenceZpl, ...others })).result;
  assert.equal((await compare(TWINS, TWINS)).verdict, 'match');
  const moved = await compare(TWINS, TWINS.replace('^FO50,50', '^FO51,50'));
  assert.deepEqual([moved.verdict, moved.reference.source], ['different', 'zpl']);
  const clock = '^XA^FO40,40^A0N,40^FC%^FD%H:%M:%S^FS^XZ';
  assert.equal((await compare(clock, clock)).verdict, 'match');
  const none = await compare(TWINS, '^XA^PW400^XZ');
  assert.deepEqual([none.verdict, none.reference.status], ['not_compared', 'nothing_to_print']);
  await assert.rejects(call('compare_labels', { zpl: TWINS }), /Give either referenceZpl or referencePng/);
  await assert.rejects(compare(TWINS, TWINS, { referencePng: 'AAAA' }), /Give either referenceZpl or referencePng/);
});

/** A PNG with these headers [width, height, interlace] and no more data than it needs to look right. */
function forge(...headers) {
  const chunk = (type, data) => {
    const part = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32 ? crc32(part) : 0);
    return Buffer.concat([length, part, sum]);
  };
  const parts = headers.map(([width, height, interlace = 0]) => {
    const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, interlace]);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    return chunk('IHDR', header);
  });
  const signature = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
  const data = chunk('IDAT', deflateSync(Buffer.alloc(100)));
  return Buffer.concat([signature, ...parts, data, chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

toolTest('a reference that could need too much memory is refused before it is unpacked', async (call) => {
  const compare = (referencePng) => call('compare_labels', { zpl: TWINS, referencePng });
  await assert.rejects(compare(forge([20000, 20000])), /limit_exceeded: The image of 20000 x 20000 dots/);
  await assert.rejects(compare(forge([812, 1218, 1])), /invalid_arguments: referencePng: is interlaced/);
  await assert.rejects(compare(forge([812, 1218], [20000, 20000])), /invalid_arguments: referencePng: is damaged/);
  await assert.rejects(compare(forge([0, 9])), /invalid_arguments: referencePng: has no pixels/);
  await assert.rejects(compare('data:image/gif;base64,AAAA'), /must be a PNG file as Base64/);
  await assert.rejects(compare('/etc/passwd'), /referencePng/);
  const { result } = await compare(forge([10, 10]));
  assert.equal(result.verdict, 'size_mismatch'); // without unpacking it
});

toolTest('texts that are printed over each other are only looked for when it is asked', async (call) => {
  const zpl = '^XA^FO20,20^A0N,32,32^FDLOT-A^FS^FO24,24^A0N,32,32^FDLOT-B^FS^XZ';
  const check = (args) => call('validate_label', { zpl, paper: { width: 2, height: 1 }, ...args });
  const { result: fast, text } = await check();
  assert.deepEqual([fast.verdict, fast.findings, fast.skipped, fast.notAsked], ['clean', [], [], ['overlaps']]);
  assert.match(text, /overlaps: true/);
  const { result: whole, text: told } = await check({ overlaps: true });
  assert.deepEqual([whole.verdict, whole.findings.map(({ id }) => id)], ['warnings', ['text_overlaps']]);
  assert.deepEqual(whole.notAsked, []);
  assert.doesNotMatch(told, /overlaps: true/);
});
