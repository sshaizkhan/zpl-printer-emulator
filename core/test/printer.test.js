const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const zlib = require('node:zlib');
const { PNG } = require('pngjs');
const { VirtualPrinter, defaults, fields, render } = require('..');
const { checksum } = require('../image-data');
const { Storage } = require('../storage');

const LABEL = '^XA^FO50,50^A0N,50,50^FDHello^FS^XZ';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isPng = (buffer) => buffer.subarray(1, 4).toString() === 'PNG';
const pngSize = (buffer) => [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];

let folder;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-core-'));
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

function createPrinter(configs, options) {
  const printer = new VirtualPrinter({ ...defaults, ...configs }, options);
  printer.log = [];
  for (const event of ['label', 'saved', 'command', 'render-error', 'save-error', 'rejected']) {
    printer.on(event, (detail) => printer.log.push([event, detail]));
  }
  printer.names = () => printer.log.map(([event]) => event);
  return printer;
}

// Starts the printer on a free port, sends each part, and returns what came back
async function send(printer, parts, { gap = 0, linger = 400 } = {}) {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => probe.once('listening', resolve));
  Object.assign(printer.configs, { host: '127.0.0.1', port: String(probe.address().port) });
  await new Promise((resolve) => probe.close(resolve));
  assert.equal(await printer.start(), null);
  const sock = net.connect(printer.configs.port, '127.0.0.1');
  let reply = '';
  sock.on('data', (data) => (reply += data));
  for (const part of parts) {
    sock.write(part);
    await wait(gap);
  }
  await wait(linger);
  printer.stop();
  return reply;
}

test('labels are rendered offline at the configured size', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('no network request expected'));
  const printer = createPrinter({ width: '50.8', height: '25.4', unit: '3', density: '12' });
  await printer.receive(LABEL);
  const [[event, label]] = printer.log;
  assert.equal(event, 'label');
  assert.ok(isPng(label.image));
  assert.deepEqual(pngSize(label.image), [600, 300]);
  assert.deepEqual([label.zpl, label.width, label.height], [LABEL, 2, 1]);
});

test('every barcode type of the label designer is drawn as bars, not as text', async () => {
  const barcodes = {
    'BCN,80,N': 'ABC123',
    'B3N,N,80,N': 'A1',
    'BKN,N,80,N,N,A,B': '12345',
    'BMN,B,80,N': '123456',
    'BZN,40,N': '12345',
    'B5N,40,N': '12345678901',
    'BZN,40,N,N,3': '01234567094987654321',
    'BEN,80,N': '590123412345',
    'BQN,2,4': 'QA,HELLO',
    'BXN,6,200': 'HELLO',
    'B7N,8,5': 'HELLO',
    'BON,4': 'HELLO',
  };
  const blank = await render('^XA^FO50,50^FD ^FS^XZ', defaults);
  for (const [command, data] of Object.entries(barcodes)) {
    const image = await render(`^XA^FO50,50^${command}^FD${data}^FS^XZ`, defaults);
    const text = await render(`^XA^FO50,50^FD${data}^FS^XZ`, defaults);
    assert.ok(!image.equals(blank) && !image.equals(text), `^${command} has no bars`);
  }
});

test('a last field without ^FS is printed', async () => {
  assert.deepEqual(await render(LABEL.replace('^FS', ''), defaults), await render(LABEL, defaults));
});

test('completes barcode data like a printer', async () => {
  const field = (barcode, data) => render(`^XA^FO50,50^BY3${barcode}^FD${data}^FS^XZ`, defaults);
  // The check character of Code 39 is asked for with Y
  assert.deepEqual(await field('^B3N,Y,100', 'BIN 7'), await field('^B3N,N,100', 'BIN 7B'));
  // Interleaved 2 of 5 needs pairs of digits
  assert.deepEqual(await field('^B2N,100', '12345'), await field('^B2N,100', '012345'));
  // UPC-E is given as manufacturer and product, and printed as a short number
  assert.deepEqual(await field('^B9N,100', '1230000045'), await field('^B9N,100', '0123453'));
});

test('rendering goes on after the renderer has crashed', async () => {
  const before = await render(LABEL, defaults);
  await assert.rejects(render(LABEL, { ...defaults, width: '999', height: '999' }), /cannot be rendered/);
  assert.deepEqual(await render(LABEL, defaults), before);
});

test('a PDF is rendered offline', async () => {
  assert.equal((await render(LABEL, defaults, { format: 'pdf' })).subarray(0, 5).toString(), '%PDF-');
});

test('ZPL that prints nothing is reported, and the next label still prints', async () => {
  const printer = createPrinter();
  await printer.receive('^XA^FO1,1^FD^FS^XZ' + LABEL);
  assert.deepEqual(printer.names(), ['render-error', 'label']);
  assert.match(printer.log[0][1].message, /prints nothing/);
});

test('only ^XA...^XZ with something to print becomes a label', async () => {
  const setup = '^XA~TA000~JSN^LT0^MNW^MTT^PON^LH0,0^PR4,4^LRN^CI0^XZ';
  for (const zpl of ['^XA^XZ', '^XA^PH^XZ', setup, '^XA^LLx^PW^MNX^XZ', 'no ZPL', '^XZ', '^PW812']) {
    const printer = createPrinter({ zplPaperOut: true, saveLabels: true, path: folder, filetype: '3' });
    await printer.receive(zpl);
    assert.deepEqual(printer.names(), ['command'], zpl);
    assert.match(printer.log[0][1].message, /^Ignored/);
    assert.equal(printer.status.waiting, 0);
  }
  assert.deepEqual(fs.readdirSync(folder), []);
});

test('fields outside ^XA and ^XZ are reported and not printed', async () => {
  const field = '^FO50,50^FDHello^FS';
  const run = async (zpl) => {
    const printer = createPrinter();
    await printer.receive(zpl);
    return printer.log;
  };
  const log = await run(`${field}^XZ${field}${LABEL}^XA${field}`);
  assert.deepEqual(
    log.map(([event, detail]) => [event, detail.message ?? detail.zpl]),
    [
      ['render-error', 'Fields without ^XA before them are not printed'],
      ['render-error', 'Fields without ^XA before them are not printed'],
      ['render-error', 'A label without ^XZ at its end is not printed'],
      ['label', LABEL],
    ]
  );
});

test('the text that drivers send does not change a stored graphic, nor the label that recalls it', async () => {
  const [driver, data] = ['CT~~CD,~CC^~CT~', 'FF818181818181FF'];
  const compressed = `:Z64:${zlib.deflateSync(Buffer.from(data, 'hex')).toString('base64')}:`;
  const label = '^XA^FO5,5^XGE:A.GRF,9,9^FS^XZ';
  const draw = async (...sent) => {
    const printer = createPrinter();
    for (const zpl of sent) await printer.receive(zpl);
    return printer.log.at(-1)[1].image;
  };
  const expected = await draw(`~DGE:A.GRF,8,1,${data}`, label);
  assert.ok(isPng(expected));
  for (const download of [
    `~DGE:A.GRF,8,1,${data}`,
    `~DYE:A,A,G,8,1,${data}`,
    '~DGE:A.GRF,8,1,FF81:::::!',
    `~DGE:A.GRF,8,1,${compressed}${checksum(compressed.slice(5, -1))}`,
  ]) {
    assert.deepEqual(await draw(download + driver, label), expected, download);
    assert.deepEqual(await draw(download, driver + label), expected, download);
    assert.deepEqual(await draw(`${download}\r\n`, `${driver}\r\n${label}`), expected, download);
  }
});

test('the output of a Zebra driver prints one label, with the graphic sent before it', async () => {
  const graphic = '~DGR:A.GRF,8,1,FF818181818181FF';
  const printer = createPrinter();
  await printer.receive(`CT~~CD,~CC^~CT~^XA~TA000^MNW^XZ${graphic}^XA^FO5,5^XGR:A.GRF,9,9^FS^XZ^XA^IDR:A.GRF^FS^XZ`);
  assert.deepEqual(
    printer.log.slice(0, -1).map(([, { message }]) => message),
    ['Ignored, it prints nothing', 'Stored as R:A.GRF', 'Deleted R:A.GRF']
  );
  const [, { zpl, image }] = printer.log.at(-1);
  assert.ok(zpl.startsWith(graphic));
  assert.ok(!image.equals(await render('^XA^FO5,5^FD ^FS^XZ', defaults)));
});

// The labels of a printer, as their ZPL without line breaks
const printed = (printer) =>
  printer.log.filter(([event]) => event === 'label').map(([, { zpl }]) => zpl.replaceAll('\n', ''));
const messages = (printer) => printer.log.filter(([event]) => event !== 'label').map(([, { message }]) => message);

test('a stored format prints with the data of later jobs', async () => {
  const printer = createPrinter();
  await printer.receive(
    '^XA^DFE:Order.zpl^FS^FO50,50^A0N,50^FN1"Name"^FS^FO50,150^BCN,80^FN2^FS^FO50,300^FDFixed^FS^XZ'
  );
  assert.deepEqual(messages(printer), ['Stored as E:ORDER.ZPL']);
  await printer.receive('^XA^XFE:ORDER.ZPL^FS^FN1^FH^FDJ_41N^FS^FN2^FD12345^FS^XZ');
  await printer.receive('^XA^XFORDER^FS^FN2^FD678^FS^FO9,9^FDmore^FS^XZ'); // any drive, and no data for field 1
  assert.deepEqual(
    printer.log.filter(([event]) => event === 'label').map(([, { zpl }]) => fields(zpl).map(({ data }) => data)),
    [
      ['JAN', '12345', 'Fixed'],
      ['678', 'Fixed', 'more'],
    ]
  );
  const [first] = printed(printer);
  assert.equal(first, '^XA^FO50,50^A0N,50^FH^FDJ_41N^FS^FO50,150^BCN,80^FD12345^FS^FO50,300^FDFixed^FS^FS^XZ');
});

test('field numbers are merged like the documentation says', async () => {
  const merge = async (...jobs) => {
    const printer = createPrinter();
    for (const job of jobs) await printer.receive(job);
    return printed(printer).at(-1);
  };
  // One value for several fields, also without a stored format
  assert.equal(
    await merge('^XA^FO1,1^FN1^FDa^FS^FO2,2^FN1^FS^FO3,3^FN1^FS^FO4,4^FDb^FS^XZ'),
    '^XA^FO1,1^FDa^FS^FO2,2^FDa^FS^FO3,3^FDa^FS^FO4,4^FDb^FS^XZ'
  );
  // The data of the stored format wins, and a tilde ends the data
  assert.equal(
    await merge('^XA^DFT^FS^FO1,1^FN1^FDa^FS^FO2,2^FN2^FS^XZ', '^XA^XFT^FS^FN2^FDb~c^FS^XZ'),
    '^XA^FO1,1^FDa^FS^FO2,2^FDb^FS^FS~c^XZ'
  );
  // Settings before the data also count for the other fields
  assert.equal(
    await merge('^XA^PW400^CF0,60^FN1^FH^FD_41^FS^FO1,1^FN1^FS^XZ'),
    '^XA^PW400^CF0,60^FO1,1^FH^FD_41^FS^XZ'
  );
  // A graphic is a field of its own, also without ^FS
  assert.equal(await merge('^XA^FO1,1^FN1^FS^FO2,2^GB9,9,9^FO3,3^FN1^FDa^FS^XZ'), '^XA^FO1,1^FDa^FS^FO2,2^GB9,9,9^XZ');
  // A stored format can recall another one, but not itself
  assert.equal(
    await merge('^XA^DFA^FS^FO1,1^BCN,9^FN1^FS^XFB^FS^XZ', '^XA^DFB^FS^FO2,2^FN2^FS^XFA^XZ', '^XA^XFA^FN2^FDx^FS^XZ'),
    '^XA^FO1,1^FS^FO2,2^FDx^FS^FS^XZ'
  );
});

test('^FE puts numbered fields, or parts of them, into the data of others', async () => {
  const numbered = '^FO1,1^FN1^FDab^FS^FN2^FDXYZ^FS';
  const print = async (field) => {
    const printer = createPrinter();
    await printer.receive(`^XA${numbered}^FO9,9${field}^FS^XZ`);
    return fields(printed(printer)[0]).at(-1).data;
  };
  assert.equal(await print('^A0N,30^FE#^FD#1#-#2#'), 'ab-XYZ');
  assert.equal(await print('^BCN,60^FE#^FD#1#-#2#'), 'ab-XYZ');
  assert.equal(await print('^BQN,2,3^FE%^FDQA,%2%/%1%'), 'XYZ/ab');
  assert.equal(await print('^FE#^FD#2,f,2,1##2,b,1,2#'), 'YYZ');
  assert.equal(await print('^FE#^FD<#7#> #1# 50#'), '<> ab 50#'); // no field 7, and a mark without a second one
  assert.equal(await print('^FN3^FE#^FD#1#!^FS^FO9,50^FE#^FD(#3#)'), '(ab!)');

  // Only what has no position is not printed, also in a stored format
  const printer = createPrinter();
  await printer.receive('^XA^DFR:E.ZPL^FS^FN1^FS^FO9,9^FE#^FD#1#^FS^XZ^XA^XFR:E.ZPL^FS^FN1^FDab^FS^XZ');
  await printer.receive(`^XA${numbered}^FO9,9^FE#^FD#1##2#^FS^XZ`);
  assert.deepEqual(
    printed(printer).map((zpl) => fields(zpl).map(({ data }) => data)),
    [['ab'], ['ab', 'abXYZ']]
  );
});

test('fields have the text of a block as it is printed', () => {
  const read = (block, data) => fields(`^XA^FO9,9${block}^FD${data}^FS^XZ`)[0].data;
  assert.equal(read('^FB300,3', 'C:\\\\dir so\\-ft\\&two\\x'), 'C:\\dir soft\ntwox');
  assert.equal(read('^TBN,300,99', 'a<<>b<c>\\&d\\-e'), 'a<b\nd\\-e');
  assert.equal(read('', 'a\\-b<c>'), 'a\\-b<c>');
});

test('the data of a ^FN is read with the character set that counts where it stands', async () => {
  const format = '^XA^DFR:C.ZPL^FS^FO50,50^A0N,40^FN1^FS^FO50,99^FN2^FS^XZ';
  const print = async (data, stored = format) => {
    const printer = createPrinter();
    await printer.receive(`${stored}^XA^XFR:C.ZPL^FS${data}^FS^XZ`);
    return fields(printed(printer)[0]).map((field) => field.data);
  };
  assert.deepEqual(await print('^CI28^FN1^FDCafé'), ['Café']);
  assert.deepEqual(await print('^CI28^FN1^FH^FDCaf_C3_A9'), ['Café']);
  assert.deepEqual(await print('^CI28^FN1^FDé^FS^CI0^FN2^FH^FD_82'), ['é', 'é']);
  // What the format prints after such a field still has its own
  assert.deepEqual(await print('^CI28^FN1^FDé', format.replace('^XZ', '^FO9,9^FH^FD_82^FS^XZ')), ['é', 'é']);
  assert.deepEqual(await print('^CI28^FN1^FDé', format.replace('^FO', '^CI0^FO')), ['é']); // the set of the format
});

test('stored graphics are kept until they are deleted', async () => {
  const graphic = '~DGR:BOX.GRF,8,1,FF818181818181FF';
  const label = '^XA^FO5,5^XGbox,9,9^FS^XZ';
  const printer = createPrinter();
  await printer.receive(graphic);
  await printer.receive(label);
  await printer.receive(label.replace('box', 'R:BOX.GRF'));
  assert.deepEqual(printed(printer), Array(2).fill(`${graphic}^XA^FO5,5^XGR:BOX.GRF,9,9^FS^XZ`));

  let reply = '';
  const ask = async (zpl) => {
    await printer.receive(zpl, (response) => (reply = response.toString()));
    return reply;
  };
  assert.match(await ask('~HS'), /,1,001\x03/); // a graphic is stored
  assert.match(await ask('~DYR:LOGO,A,G,1,1,FF^XA^HWR:*.GRF^XZ'), /R:BOX +\.GRF +8 .*\r\n.*R:LOGO +\.GRF +1 /);

  printer.log = [];
  await printer.receive(`^XA^IDR:B*.GRF^FS^XZ${label}^XA^XFR:NONE^FS^XZ^XA^EG^XZ^XA^IDR:LOGO.GRF^XZ`);
  assert.deepEqual(messages(printer), [
    'Deleted R:BOX.GRF',
    'The graphic BOX.GRF is not stored',
    'The format R:NONE.ZPL is not stored',
    'Deleted R:LOGO.GRF',
    'There is no such file',
    'This ZPL prints nothing', // the label without its graphic
  ]);
});

// The black dots of an image, as "x,y"
function blackDots(image) {
  const { width, data } = PNG.sync.read(image);
  const dots = [];
  for (let i = 0; i < data.length / 4; i++) if (data[i * 4] < 128) dots.push(`${i % width},${Math.floor(i / width)}`);
  return dots;
}

test('^IS stores a label as an image, which other labels recall', async () => {
  const printer = createPrinter({ width: '2', height: '1', density: '8' });
  const images = () => printer.log.filter(([event]) => event === 'label').map(([, { image }]) => blackDots(image));
  const form = '^FO10,10^GB99,50,3^FS^FO20,20^A0N,30^FDForm^FS';
  await printer.receive(`^XA${form}^ISR:FORM.GRF,Y^XZ^XA^ILR:FORM.GRF^FS^XZ`); // recalled in the same job
  const [original, recalled] = images();
  assert.ok(original.length > 500);
  assert.deepEqual(recalled, original);

  // N does not print. ^XG recalls it too, also as PNG, and a stored image can be part of another.
  await printer.receive('^XA^FO0,0^ILR:FORM.GRF^FS^FO0,99^GB9,9,9^FS^PQ5^ISE:FORM.PNG,N^FS^XZ');
  assert.equal(images().length, 2);
  await printer.receive('^XA^FO100,0^XGE:FORM.PNG,1,1^FS^XZ');
  assert.equal(images().at(-1).length, original.length + 81);
  assert.ok(images().at(-1).includes('100,99'));

  let reply;
  await printer.receive('^XA^HWE:*.PNG^XZ', (response) => (reply = response.toString()));
  assert.match(reply, /E:FORM +\.PNG +10353 /); // 203 rows of 51 bytes
  printer.log = [];
  await printer.receive('^XA^IDE:FORM.PNG^FS^XZ^XA^ILE:FORM.PNG^FS^FDx^FS^XZ');
  assert.deepEqual(messages(printer), ['Deleted E:FORM.PNG', 'The graphic E:FORM.PNG is not stored']);
});

test('an image is replaced, also while a fault holds the labels', async () => {
  const printer = createPrinter({ width: '2', height: '1', density: '8', zplPaperOut: true });
  const store = (x) => `^XA^FO${x},0^GB9,9,9^FS^ISR:A.GRF,N^FS^XZ`;
  await printer.receive(`${store(0)}^XA^ILR:A.GRF^FS^XZ${store(50)}^XA^ILR:A.GRF^FS^XZ`);
  printer.configs.zplPaperOut = false;
  printer.update();
  await printer.printing;
  const first = printer.log.filter(([event]) => event === 'label').map(([, { image }]) => blackDots(image)[0]);
  assert.deepEqual(first, ['0,0', '50,0']);
});

test('an image is as wide as ^PW, and is not turned twice', async () => {
  const printer = createPrinter({ width: '2', height: '1', density: '8' });
  const setup = '^XA^PW200^POI^LT5';
  await printer.receive(`${setup}^FO0,0^GB300,9,9^FS^ISR:A.GRF,Y^FS^XZ${setup}^ILR:A.GRF^FS^XZ`);
  const [original, recalled] = printer.log.filter(([event]) => event === 'label').map(([, { image }]) => image);
  assert.equal(blackDots(original).length, 200 * 9);
  assert.deepEqual(blackDots(recalled), blackDots(original));
});

test('an image that cannot be stored is reported', async () => {
  let fail = false;
  const renderOrFail = (...args) => (fail ? Promise.reject(new Error('Failed')) : render(...args));
  const printer = createPrinter({}, { render: renderOrFail });
  await printer.receive('~DGR:A.GRF,6250000,6250000,FF,');
  await printer.receive('^XA^FDx^FS^ISR:B.GRF,N^XZ');
  assert.equal(messages(printer).at(-1), 'R:B.GRF is not stored: drive R: is full');
  fail = true;
  await printer.receive('^XA^FDx^FS^ISE:B.GRF,N^XZ');
  assert.equal(messages(printer).at(-1), 'Failed');
  assert.equal(printer.storage.list('E', 'B').length, 0);
});

test('all drives but R: can be kept for a restart', async () => {
  const printer = createPrinter({ width: '2', height: '1', density: '8' });
  let changes = 0;
  printer.on('files-changed', () => changes++);
  await printer.receive('~DGR:A.GRF,1,1,FF^XA^DFR:A^FS^FDx^FS^XZ^XA^IDR:A.GRF^FS^XZ');
  await printer.check('~DGE:A.GRF,1,1,FF^XA^FDx^FS^ISE:B.GRF^XZ^XA^IDE:*.*^FS^XZ');
  assert.equal(changes, 0);

  await printer.receive('~DGE:A.GRF,1,1,FF~DGE:A.GRF,1,1,FF^XA^DFB:F^FS^FO9,9^FN1^FS^XZ');
  assert.equal(changes, 1); // once for all that came together
  await printer.receive('^XA^FO0,0^GB9,9,9^FS^ISE:I.GRF,N^XZ');
  assert.equal(changes, 2);

  const files = JSON.parse(JSON.stringify(printer.storedFiles));
  const restarted = createPrinter(printer.configs, { files });
  assert.deepEqual(restarted.storedFiles, printer.storedFiles);
  await restarted.receive('^XA^ILE:I.GRF^FS^FO50,0^XGE:A.GRF^FS^XFB:F.ZPL^FS^XZ');
  assert.deepEqual(messages(restarted), []);
  assert.equal(blackDots(restarted.log[0][1].image).length, 81 + 8);

  await restarted.receive('^XA^JBE^XZ^XA^JB^XZ');
  assert.deepEqual(
    restarted.storedFiles.map(({ name }) => name),
    ['F']
  );
});

test('a full drive refuses files', async () => {
  const printer = createPrinter();
  await printer.receive('~DGR:A.GRF,6000000,6000000,FF,~DGR:B.GRF,6000000,6000000,FF,~DGE:B.GRF,6000000,6000000,FF,');
  assert.deepEqual(messages(printer), [
    'R:B.GRF is not stored: drive R: is full',
    'Stored as R:A.GRF',
    'Stored as E:B.GRF',
  ]);
  await printer.receive('~DGR:A.GRF,6000001,6000001,FF,'); // replaces the file
  assert.equal(messages(printer).at(-1), 'Stored as R:A.GRF');
});

test('^PQ prints copies with serial numbers', async () => {
  let rendered = 0;
  const render = async () => Buffer.from(String(++rendered));
  const serials = async (parameters, serial = 'BOX0009A,1,Y') => {
    rendered = 0;
    const printer = createPrinter({}, { render });
    await printer.receive(`^XA^FO5,5^SN${serial}^FS^PQ${parameters}^XZ`);
    assert.equal(printer.copies.odometer.labels, printed(printer).length);
    return printed(printer).map((zpl) => fields(zpl)[0].data);
  };
  assert.deepEqual(await serials('3'), ['BOX0009A', 'BOX0010A', 'BOX0011A']);
  assert.deepEqual(await serials('3,0,2,Y'), ['BOX0009A', 'BOX0009A', 'BOX0010A']);
  assert.equal(rendered, 2); // the same label is not rendered again
  assert.deepEqual(await serials('3', '01,-1,Y'), ['01', '00', '99']);
  assert.deepEqual(await serials('2', '7'), ['7', '8']);
  // Without leading zeros, those of the value and the spaces before it still make room for more digits
  assert.deepEqual(await serials('3', '008,1,N'), ['8', '9', '10']);
  assert.deepEqual(await serials('3', '   8,1,N'), ['   8', '   9', '  10']);
  assert.deepEqual(await serials('3', 'A  98B,1'), ['A  98B', 'A  99B', 'A 100B']);
  assert.deepEqual(await serials('2', '1000,-1'), ['1000', '999']);
  assert.deepEqual(await serials('2', ''), ['1', '2']);
  for (const one of ['', '0', '1,0,1,Y']) assert.deepEqual(await serials(one), ['BOX0009A']);
  assert.equal((await serials('5000')).length, 1000);
});

test('a label with far too many copies is printed as fast as others', async () => {
  const label = (copies) => `^XA^FO9,9^GB50,50,3^FS^PQ${copies}^XZ`;
  const one = await render(label(1), defaults);
  for (const format of ['png', 'pdf']) {
    const started = performance.now();
    const many = await render(label(99999999), defaults, { format });
    assert.ok(performance.now() - started < 2000); // it took 9 seconds and gigabytes of memory, and failed
    if (format === 'png') assert.deepEqual(many, one);
  }
});

test('formats that recall each other many times do not stop the printer', async () => {
  const twice = (i) => `^XA^DFR:F${i + 1}.ZPL^FS^XFR:F${i}.ZPL^FS^XFR:F${i}.ZPL^FS^XZ`;
  const formats = `^XA^DFR:F0.ZPL^FS^FO9,9^GB9,9,9^FS^XZ${Array.from({ length: 40 }, (_, i) => twice(i)).join('')}`;
  const printer = createPrinter({});
  const started = performance.now();
  await printer.receive(`${formats}^XA^XFR:F40.ZPL^FS^XZ^XA^XFR:F3.ZPL^FS^XZ`);
  assert.ok(performance.now() - started < 5000); // it doubled the time for each of them
  const told = printer.log
    .map(([, { message }]) => message)
    .filter((message) => /recalls more than 1000/.test(message));
  assert.equal(told.length, 1);
  assert.equal(printed(printer).at(-1).match(/\^GB/g).length, 8);
});

test('the data of a PDF417 is what a scanner reads', () => {
  for (const [data, read] of Object.entries({
    'a\\&b': 'a\r\nb',
    'C:\\\\new\\\\&': 'C:\\new\\&',
    'a\\b\\': 'ab\\',
  }))
    assert.equal(fields(`^XA^FO9,9^B7N,6^FD${data}^FS^XZ`)[0].data, read);
});

// The data of each copy of a field
async function serials(field, copies = 4) {
  const printer = createPrinter({}, { display: true, render: async () => Buffer.alloc(1) });
  await printer.receive(`^XA^FO9,9${field}^FS^PQ${copies}^XZ`);
  const labels = printer.log.filter(([event]) => event === 'label');
  return labels.map(([, { zpl }]) => fields(zpl)[0].data).join(' ');
}

test('^SF counts through the characters of its mask', async () => {
  for (const [field, expected] of Object.entries({
    // From Zebra's programming guide
    '^FD12A^SFnnA,F': '12A 12F 12K 12P',
    '^FDBL0098^SFAAdddd,1': 'BL0098 BL0099 BL0100 BL0101',
    '^FDBL9999^SFAAdddd,1': 'BL9999 BM0000 BM0001 BM0002',
    '^FDBL00-8^SFAAdd%d,1%1': 'BL00-8 BL01-9 BL03-0 BL04-1',
    '^FDzzZ^SFnnN,I': 'zzZ 00H 00Z 01H',
    '^FDzzZ^SFnnN,i': 'zzZ zzZ zzZ zzZ', // the mask counts through capital letters
    // As printed by Labelary
    '^FD08^SFdd': '08 09 10 11',
    '^FDAZ^SFAA': 'AZ BA BB BC',
    '^FDfe^SFhh,1': 'fe ff 00 01',
    '^FD06^SFOO,1': '06 07 10 11',
    '^FD05^SFdd,99': '05 04 03 02',
    '^FD98^SFdddddd,1': '98 99 00 01',
    '^FD108^SFddd,11111': '108 219 330 441',
    '^FD123^SF%d%,1%': '123 133 143 153',
    '^FD1X9^SFddd,1': '1X9 2X0 2X1 2X2',
    '^FD05^SF,1': '05 05 05 05',
    '^FD_31^SFdd,1': '_31 _32 _33 _34',
    '^SFdd,1^FV08': '08 09 10 11',
    '^SFdd,1^FT5,5^FD08': '08 09 10 11', // the commands of a field can come before its position
    '^FH^FT5,5^FD_30_38^SFdd,1': '08 09 10 11',
    '^FH^FD0_38^SFdd,1': '08 09 10 11',
    '^CI28^FH$^FD8$C3$A9^SFd%,1%': '8é 9é 0é 1é',
    '^FH^FD_5E8^SFdd,1': '^8 ^9 ^0 ^1',
  })) {
    assert.equal(await serials(field), expected, field);
  }
});

test('only the last 12 digits of ^SN count', async () => {
  const printer = createPrinter({}, { render: async () => Buffer.from('image') });
  const second = async (serial) => {
    await printer.receive(`^XA^FO5,5^SN${serial}^FS^PQ2^XZ`);
    return /\^SN([^,]*)/.exec(printer.log.at(-1)[1].zpl)[1];
  };
  assert.equal(await second('123456999999999999,1,Y'), '123456000000000000');
  assert.equal(await second('A999999999999B,1,Y'), 'A000000000000B');
  assert.equal(await second('123456000000000009,1,N'), '123456000000000010');
});

test('^SN counts from the characters that ^FH writes', async () => {
  for (const [codes, characters] of [
    ['^FH^SNA_41_42,1,N', '^SNAAB,1,N'],
    ['^FH^SNA_30_39,1,N', '^SNA09,1,N'],
    ['^FH^SNA_30_39,1,Y', '^SNA09,1,Y'],
    ['^CI28^FH$^SN9$2B$C3$A9,2,N', '^CI28^SN9+é,2,N'], // the digits of codes do not count
    ['^FH^SN9_82,2,N', '^CI28^SN9é,2,N'],
    ['^SN9é,2,N', '^CI28^SN9├®,2,N'],
    ['^BCN,40^FH^SN_31_39,1,N', '^BCN,40^SN19,1,N'],
  ]) {
    const [one, other] = await Promise.all(
      [codes, characters].map(async (field) => {
        const printer = createPrinter({ width: '2', height: '1' });
        await printer.receive(`^XA^FO9,9^A0,30${field}^FS^PQ3^XZ`);
        const labels = printer.log.filter(([event]) => event === 'label');
        assert.equal(labels.length, 3);
        return labels.map(([, { image, zpl }]) => [image.toString('base64'), fields(zpl)[0].data]);
      })
    );
    assert.deepEqual(one, other, codes);
  }
  const [comma] = fields('^XA^FO9,9^FH^SN1_2C000,1,Y^FS^XZ');
  assert.equal(comma.data, '1,000');
});

test('^SF counts per serial number of ^PQ, only in its own field', async () => {
  const printer = createPrinter();
  await printer.receive('^XA^FO9,9^FD08^SFdd,1^FS^FO9,90^FD08^FS^SN08,1,Y^FS^PQ4,0,2^XZ');
  const data = printer.log.map(([, { zpl }]) => fields(zpl).map((field) => field.data));
  assert.deepEqual(data, [
    ['08', '08', '08'],
    ['08', '08', '08'],
    ['09', '08', '09'],
    ['09', '08', '09'],
  ]);
});

test('^SF in a stored format counts with the data of the label', async () => {
  const printer = createPrinter();
  await printer.receive('^XA^DFR:T.ZPL^FS^FO9,9^FN1^SFdd,5^FS^XZ^XA^XFR:T.ZPL^FS^FN1^FD07^FS^PQ2^XZ');
  const labels = printer.log.filter(([event]) => event === 'label');
  assert.deepEqual(
    labels.map(([, { zpl }]) => fields(zpl)[0].data),
    ['07', '12']
  );
  assert.ok(!labels[0][1].image.equals(labels[1][1].image));
});

test('copies pause the printer, wait and can be cancelled', async () => {
  const printer = createPrinter();
  const hostStatus = async () => {
    let reply;
    await printer.receive('~HS', (response) => (reply = response.toString()));
    return reply.match(/^\x02030,0,(\d),\d+,(\d+).*\r\n.*,(\d{8}),1,/).slice(1);
  };
  await printer.receive(LABEL.replace('^XZ', '^PQ5,2^XZ') + LABEL);
  assert.equal(printed(printer).length, 2);
  assert.deepEqual(printer.status, { waiting: 4, heldBy: ['zplPrinterPaused'] });
  assert.deepEqual(await hostStatus(), ['1', '002', '00000003']);
  await printer.receive('~PS');
  await printer.printing;
  assert.equal(printed(printer).length, 4);
  await printer.receive('~JA~PS');
  await printer.printing;
  assert.deepEqual([printed(printer).length, printer.status.waiting], [4, 0]);

  // While they are printed
  const job = printer.receive(LABEL.replace('^XZ', '^PQ900^XZ'));
  await new Promise((resolve) => printer.once('label', resolve));
  await printer.receive('~JA');
  await job;
  await printer.printing;
  assert.ok(printed(printer).length < 100);
});

test('a Labelary server is used when one is set', async () => {
  const image = '\x89PNG\r\n\x1a\n from-server'; // without this start, it would be no image
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (data) => (body += data));
    req.on('end', () => {
      requests.push([req.url, req.headers.accept, body]);
      if (body.includes('bad')) res.statusCode = 400;
      res.end(image, 'latin1');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const printer = createPrinter({ width: '20' }, { labelaryUrl: `http://127.0.0.1:${server.address().port}` });
  await printer.receive(LABEL + '^XA^FDbad^FS^XZ');
  server.close();
  assert.deepEqual(requests[0], ['/v1/printers/8dpmm/labels/15x6/0/', 'image/png', LABEL]);
  assert.deepEqual(printer.names(), ['label', 'render-error']);
  assert.equal(printer.log[0][1].image.toString('latin1'), image);
});

test('commands are answered in order and separated from labels', async () => {
  const printer = createPrinter({ zplPaperOut: 'true', zplPrinterPaused: true, hqesMediaOut: true });
  const replies = [];
  let changed = 0;
  printer.on('config-changed', () => changed++);
  await printer.receive(`~hs${LABEL}~PS~HS~HQES`, (reply) => replies.push(reply.toString()));
  assert.equal(replies.length, 1);
  assert.deepEqual(replies[0].match(/030,\d,\d/g), ['030,1,1', '030,1,0']); // ~PS ended the pause
  assert.match(replies[0], /ERRORS: +1 00000000 00000001\r\nWARNINGS: +0 00000000 00000000\x03$/);
  assert.equal(changed, 1);
  assert.equal(printer.status.waiting, 1); // paper is still out
  Object.assign(printer.configs, { zplPaperOut: 'false', hqesMediaOut: false });
  printer.update();
  await printer.printing;
  assert.equal(printer.log.at(-1)[1].zpl, LABEL);
});

test('~HQES can be switched off', async () => {
  const printer = createPrinter({ disableHqes: true });
  await printer.receive('~HQES', () => assert.fail('no reply expected'));
  assert.deepEqual(printer.log, []);
});

test('driver output is kept intact, and base64 is decoded', async () => {
  const printer = createPrinter({ saveLabels: true, path: folder }, { display: false });
  const fromDriver = 'CT~~CD,~CC^~CT~' + LABEL;
  await printer.receive(fromDriver);
  await printer.receive(Buffer.from(LABEL).toString('base64'));
  assert.equal(fs.readFileSync(path.join(folder, 'LBL000001.raw'), 'utf8'), fromDriver);
  assert.equal(fs.readFileSync(path.join(folder, 'LBL000002.raw'), 'utf8'), LABEL);
});

test('saved labels continue after existing files', async () => {
  fs.writeFileSync(path.join(folder, 'LBL000007.png'), 'keep');
  const printer = createPrinter({ saveLabels: 'true', filetype: '1', path: folder, counter: 2 });
  await printer.receive(LABEL);
  printer.configs.filetype = '2';
  await printer.receive(LABEL);
  assert.deepEqual(fs.readdirSync(folder), ['LBL000007.png', 'LBL000008.png', 'LBL000009.pdf']);
  assert.equal(fs.readFileSync(path.join(folder, 'LBL000007.png'), 'utf8'), 'keep');
  assert.equal(printer.configs.counter, 9);
});

for (const [filetype, extension] of [
  ['1', 'png'],
  ['2', 'pdf'],
  ['3', 'raw'],
]) {
  test(`printers that save ${extension} files to one folder keep each other's labels`, async () => {
    const create = () => createPrinter({ saveLabels: true, path: folder, filetype }, { display: false });
    const printers = [create(), create()];
    for (const text of ['A1', 'B1', 'A2', 'B2']) {
      await printers[text[0] === 'A' ? 0 : 1].receive(`^XA^FO50,50^A0N,50^FD${text}^FS^XZ`);
    }
    const names = [1, 2, 3, 4].map((number) => `LBL00000${number}.${extension}`);
    assert.deepEqual(fs.readdirSync(folder), names);
    const contents = names.map((name) => fs.readFileSync(path.join(folder, name), 'latin1'));
    assert.equal(new Set(contents).size, 4);
    if (extension === 'raw')
      assert.deepEqual(
        contents.map((zpl) => /FD(..)/.exec(zpl)[1]),
        ['A1', 'B1', 'A2', 'B2']
      );
    assert.deepEqual(
      printers.map(({ log }) => log.map(([event, { fileName }]) => [event, fileName])),
      [
        [
          ['saved', names[0]],
          ['saved', names[2]],
        ],
        [
          ['saved', names[1]],
          ['saved', names[3]],
        ],
      ]
    );
    assert.deepEqual(
      printers.map(({ configs }) => configs.counter),
      [3, 4]
    );
  });
}

test('a label that cannot be written is reported, and is not counted', async (t) => {
  const printer = createPrinter({ saveLabels: true, path: folder, counter: 4 }, { display: false });
  t.mock.method(fs, 'writeFileSync', () => {
    throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
  });
  await printer.receive(LABEL);
  assert.deepEqual(
    printer.log.map(([event, { message }]) => [event, message]),
    [['save-error', 'no space left']]
  );
  assert.equal(printer.configs.counter, 4);
});

test('saving without a folder is reported', async () => {
  const printer = createPrinter({ saveLabels: true, path: null }, { display: false });
  await printer.receive(LABEL);
  assert.deepEqual(printer.names(), ['save-error']);
});

test('a label that arrives slowly is printed once, and complete', async () => {
  const printer = createPrinter();
  await send(printer, [LABEL.slice(0, 20), LABEL.slice(20)], { gap: 250 });
  assert.deepEqual(printer.names(), ['label']);
  assert.equal(printer.log[0][1].zpl, LABEL);
});

test('labels can be sent by HTTP POST, and other HTTP requests are refused', async () => {
  const printer = createPrinter();
  const label = LABEL.replace('Hello', 'POST OFFICE\r\n\r\n');
  const reply = await send(printer, [`POST / HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n${label}`]);
  assert.match(reply, /^HTTP\/1.1 200 OK/);
  assert.equal(printer.log[0][1].zpl, label);
  assert.match(await send(printer, ['GET / HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n']), /^HTTP\/1.1 500/);
  assert.equal(printer.names().at(-1), 'rejected');
});

test('codes of the usual ^BC mode also count in the modes A and U, when the data starts with one', async () => {
  const data = '>;>80204017773003486100008535>8910001>837252';
  const draw = (mode, text) => render(`^XA^FO33,40^BY2^BCN,100,,,,${mode}^FD${text}^FS^XZ`, defaults);
  const plain = await draw('N', data);
  for (const mode of ['A', 'U', ' a ']) assert.deepEqual(await draw(mode, data), plain, mode);
  assert.deepEqual(await render(`^XA^FO33,40^BY2^BCN,100,,,,A^FH^FD_3E;${data.slice(2)}^FS^XZ`, defaults), plain);
  assert.notDeepEqual(await draw('A', 'AB>5x'), await draw('N', 'AB>5x')); // the first has a >
  const read = (mode, text) => fields(`^XA^FO1,1^BCN,,,,,${mode}^FD${text}^FS^XZ`)[0].data;
  assert.equal(read('A', 'AB>5x'), 'AB>5x');
  assert.equal(read('N', 'AB>5x'), 'ABx');
  assert.equal(read('A', '>:PACK42'), 'PACK42');
});

test('the digits of a retail barcode are completed wherever its position is', async () => {
  for (const code of ['BE', 'B8', 'BU', 'B9']) {
    const [before, after] = [`^${code}N,80^FO50,50^FD123^FS`, `^FO50,50^${code}N,80^FD123^FS`];
    const more = '^FO9,300^A0N,30^FDtext^FS';
    assert.deepEqual(
      await render(`^XA${before}${more}^XZ`, defaults),
      await render(`^XA${after}${more}^XZ`, defaults),
      code
    );
  }
});

test('^FC prints the time of this computer, or the one that is given', async () => {
  const draw = (field, time) => render(`^XA^FO50,50^A0N,50${field}^FS^XZ`, defaults, { time });
  const clock = '^FC%^FD%Y-%m-%d %H:%M';
  assert.deepEqual(await draw(clock, Date.UTC(2031, 1, 3, 4, 5)), await draw('^FD2031-02-03 04:05'));
  const code = `const { render, defaults } = require(${JSON.stringify(path.join(__dirname, '..'))});
    const draw = (field) => render('^XA^FO50,50^A0N,50' + field + '^FS^XZ', defaults);
    (async () => {
      const two = (number) => String(number).padStart(2, '0');
      const texts = [0, 60000].map((ms) => new Date(Date.now() + ms)); // the minute can change meanwhile
      const image = await draw('^FC%^FD%d %H:%M');
      const expected = texts.map((now) => draw('^FD' + two(now.getDate()) + ' ' + two(now.getHours()) + ':' + two(now.getMinutes())));
      console.log((await Promise.all(expected)).some((one) => one.equals(image)));
    })();`;
  for (const TZ of ['Pacific/Kiritimati', 'America/New_York']) {
    const { stdout } = await promisify(execFile)(process.execPath, ['-e', code], { env: { ...process.env, TZ } });
    assert.equal(stdout.trim(), 'true', TZ);
  }
});

test('lengths have the same size with another unit or density', async () => {
  const at300 = { ...defaults, density: '12' };
  const draw = (zpl, settings = at300) => render(`^XA${zpl}^XZ`, settings);
  const inDots = '^FO300,150^GB600,300,30^FS^FO300,600^A0N,150^FDtext^FS';
  assert.deepEqual(await draw(`^MUI^FO1,.5^GB2,1,.1^FS^FO1,2^A0N,.5^FDtext^FS`), await draw(inDots));
  assert.deepEqual(await draw(`^MUD,150,300^FO150,75^GB300,150,15^FS^FO150,300^A0N,75^FDtext^FS`), await draw(inDots));
  assert.deepEqual(
    await draw(`^MUD,150,300^MUD^FO150,75^GB300,150,15^FS^FO150,300^A0N,75^FDtext^FS`),
    await draw(inDots)
  );
});

test('the connection is closed after a job when it is not kept alive', async () => {
  const printer = createPrinter({ keepTcpSocket: 'false' });
  let closed = false;
  printer.on('disconnected', () => (closed = true));
  printer.on('stopped', () => assert.ok(closed));
  await send(printer, [LABEL]);
});

test('a removed printer drops the labels that are still waiting', async () => {
  const printer = createPrinter();
  const done = printer.receive(LABEL + LABEL);
  printer.remove();
  await done;
  assert.deepEqual(printer.log, []);
});

const PAPER_OUT = { zplPaperOut: 'true' };
const queued = (printer) => {
  let reply;
  printer.receive('~HS', (data) => (reply = data.toString()));
  return reply.split(',')[4];
};
const printedText = (printer) =>
  printer.log.filter(([event]) => event === 'label').map(([, label]) => /FD(.*)\^FS/.exec(label.zpl)[1]);
const label = (text) => LABEL.replace('Hello', text);

test('labels wait while a fault is set, and print in order once every fault is cleared', async () => {
  const printer = createPrinter({ ...PAPER_OUT, zplHeadOpen: true });
  const statuses = [];
  printer.on('status', (status) => statuses.push(status));
  await printer.receive(label('1') + label('2'));
  await printer.receive(label('3'));
  assert.deepEqual(printer.log, []);
  assert.equal(queued(printer), '003');
  assert.deepEqual(printer.status, { waiting: 3, heldBy: ['zplPaperOut', 'zplHeadOpen'] });

  printer.configs.zplPaperOut = false;
  printer.update();
  await printer.printing;
  assert.deepEqual(printedText(printer), []);

  printer.configs.zplHeadOpen = 'false';
  printer.update();
  await printer.printing;
  assert.deepEqual(printedText(printer), ['1', '2', '3']);
  assert.equal(queued(printer), '000');
  assert.deepEqual(statuses, [
    { waiting: 2, heldBy: ['zplPaperOut', 'zplHeadOpen'] },
    { waiting: 3, heldBy: ['zplPaperOut', 'zplHeadOpen'] },
    { waiting: 3, heldBy: ['zplHeadOpen'] },
    { waiting: 0, heldBy: [] },
  ]);
});

test('a fault that occurs while printing holds the remaining labels', async () => {
  const printer = createPrinter();
  printer.once('label', () => (printer.configs.hqesMediaOut = true));
  await printer.receive(label('1') + label('2') + label('3'));
  assert.deepEqual(printedText(printer), ['1']);
  assert.deepEqual(printer.status, { waiting: 2, heldBy: ['hqesMediaOut'] });
});

test('~PP pauses and ~PS resumes, but ~PS does not clear a fault', async () => {
  const printer = createPrinter();
  await printer.receive('~PP' + label('1'));
  assert.equal(printer.status.waiting, 1);
  await printer.receive('~PS');
  await printer.printing;
  assert.deepEqual(printedText(printer), ['1']);
  Object.assign(printer.configs, PAPER_OUT);
  await printer.receive(label('2') + '~PS');
  assert.equal(printer.status.waiting, 1);
});

test('~JA cancels the waiting labels, but not the ones after it', async () => {
  const printer = createPrinter({ zplPrinterPaused: true });
  await printer.receive(label('1'));
  await printer.receive(label('2') + '~JA' + label('3') + '~PS');
  await printer.printing;
  assert.deepEqual(printedText(printer), ['3']);
});

test('warnings and unrelated errors do not stop printing', async () => {
  const printer = createPrinter({ hqesMediaNearEnd: true, hqesCleanPrinthead: true, hqesBadPrintheadElement: true });
  await printer.receive(label('1'));
  assert.deepEqual(printedText(printer), ['1']);
});

test('~HS reports an overheated printhead as over temperature', async () => {
  const printer = createPrinter({ zplHeadTooHot: true });
  let reply;
  await printer.receive('~HS', (data) => (reply = data.toString()));
  assert.match(reply, /,0,1\x03\r\n\x02001/);
});

async function ask(printer, data) {
  let reply = null;
  await printer.receive(data, (response) => (reply = response.toString()));
  return reply;
}

test('~HS has the field widths of a Zebra printer and the label length', async () => {
  const printer = createPrinter({ height: '1' });
  const lines = ['030,0,0,0203,000,0,0,0,000,0,0,0', '001,0,0,0,1,2,0,0,00000000,1,000', '0000,0'];
  assert.equal(await ask(printer, '~HS'), lines.map((line) => `\x02${line}\x03\r\n`).join(''));
  assert.equal(await ask(printer, '! U1 getvar "device.host_status"\r\n'), `"${lines.join('\r\n')}"`);
});

test('~HQES tells whether there is an error, and whether the printer is paused', async () => {
  assert.match(await ask(createPrinter(), '~HQES'), /ERRORS: +0 00000000 00000000/);
  const printer = createPrinter({ zplPrinterPaused: true, hqesRibbonOut: true, hqesCutterFault: true });
  assert.match(await ask(printer, '~HQES'), /ERRORS: +1 00000000 0001000A/);
});

test('the printer identifies itself with its settings', async () => {
  const printer = createPrinter({ model: 'ZD420', firmware: 'V84.1', serialNumber: 'ABC1' });
  assert.equal(await ask(printer, '~HI'), '\x02ZD420,V84.1,8,8192KB\x03\r\n');
  assert.equal(await ask(printer, '~HM'), '\x028192,6144,6144\x03\r\n');
  const free = async () => Number(JSON.parse(await ask(printer, '! U1 getvar "memory.ram_free"\r\n')));
  assert.equal(await free(), 6144 * 1024);
  await printer.receive(`~DGR:LARGE.GRF,2048000,100,${'0'.repeat(4096000)}`);
  assert.equal(await free(), 6144 * 1024 - 2048000);
  assert.equal(await ask(printer, '~HM'), '\x028192,6144,4144\x03\r\n');
  assert.equal(await ask(printer, '~HQSN'), '\x02SERIAL NUMBER\r\nABC1\x03');
  assert.equal(await ask(printer, '! U1 getvar "device.unique_id"\r\n'), '"ABC1"');
  assert.match(await ask(printer, '^XA^HH^XZ'), /\r\n {2}V84.1 <- {12}FIRMWARE\r\n/);
  const other = createPrinter({ port: '9101' });
  assert.equal(
    await ask(other, '~HQSN~HQHA'),
    '\x02SERIAL NUMBER\r\nEMU00009101\x03\x02MAC ADDRESS\r\n02:00:00:00:23:8d\x03'
  );
});

test('a ~HQ report that does not exist is not answered or printed', async () => {
  const printer = createPrinter();
  assert.equal(await ask(printer, '~HQXX'), null);
  assert.deepEqual(printer.names(), ['command']);
});

test('the odometer counts printed labels, not waiting ones', async () => {
  const printer = createPrinter();
  await printer.receive(LABEL + LABEL + '~PP');
  await printer.receive('~PS');
  await printer.printing;
  await printer.receive('~PP' + LABEL);
  assert.equal(await ask(printer, '! U1 getvar "odometer.total_label_count"\r\n'), '"2"');
  assert.match(await ask(printer, '~HQOD'), /\r\nTOTAL NONRESETTABLE: {9}12 "\r\n/);
});

test('^HH and ^HW are answered, and only a real label around them is printed', async () => {
  const printer = createPrinter();
  assert.match(
    await ask(printer, '^XA\n^HWE:*.FNT\n^XZ'),
    /^\x02\r\n- DIR E:\*\.FNT\r\n\* E:TT0003M_\.FNT {2}169188 {5}\r\n\r\n- +\d+ bytes free/
  );
  assert.doesNotMatch(await ask(printer, '^XA^HWR:*.*^XZ'), /TT0003M_/);
  assert.doesNotMatch(await ask(printer, '^XA^HWE:A?.*^XZ'), /TT0003M_/);
  assert.ok(!printer.names().includes('label') && !printer.names().includes('render-error'));
  await printer.receive('^XA^HH^XZ' + LABEL + LABEL.replace('^XZ', '^HH^XZ'));
  assert.deepEqual(
    printer.log.filter(([event]) => event === 'label').map(([, { zpl }]) => zpl),
    [LABEL, LABEL]
  );
});

test('Set-Get-Do settings can be read and changed', async () => {
  const printer = createPrinter();
  const get = (name) => ask(printer, `! U1 getvar "${name}"\r\n`);
  assert.equal(await get('device.languages'), '"hybrid_xml_zpl"');
  assert.equal(await get('head.latch'), '"ok"');
  assert.equal(await get('constructor'), '"?"');
  assert.equal(await ask(printer, '! U1 setvar "media.speed" "6"\r\n! U1 getvar "media.speed"\r\n'), '"6"');
  assert.match(await ask(printer, '^XA^HH^XZ'), / 6 IPS +PRINT SPEED/);
  for (const line of [
    'setvar "media.speed" "99"',
    'setvar "head.latch" "open"',
    'setvar "constructor" "x"',
    'setvar "media.speed"',
  ]) {
    assert.equal(await ask(printer, `! U1 ${line}\r\n`), null);
    assert.match(printer.log.at(-1)[1].message, /^Ignored/);
  }
  assert.equal(await get('media.speed'), '"6"');
  assert.match(await ask(printer, '! U1 do "file.dir" "E:"\r\n'), /TT0003M_/);
  assert.ok(!printer.names().includes('render-error'));
});

test('the speed and the darkness can be changed by a step', async () => {
  const printer = createPrinter();
  const values = async (name, ...changes) => {
    const all = [];
    for (const value of changes) {
      all.push(await ask(printer, `! U1 setvar "${name}" "${value}"\r\n! U1 getvar "${name}"\r\n`));
    }
    return all.map((answer) => JSON.parse(answer));
  };
  assert.deepEqual(await values('media.speed', '11', 'up', 'UP', 'down', '2', 'down', 'faster'), [
    '11',
    '12',
    '12',
    '11',
    '2',
    '2',
    '2',
  ]);
  assert.deepEqual(await values('print.tone', '12', '+2.5', '-1.0', '+99', '-99', '+', 'up'), [
    '12.0',
    '14.5',
    '13.5',
    '30.0',
    '0.0',
    '0.0',
    '0.0',
  ]);
});

test('a Set-Get-Do command without a line end is not answered', async () => {
  const printer = createPrinter();
  assert.equal(await ask(printer, '! U1 getvar "appl.name"'), null);
  assert.match(printer.log[0][1].message, /new line/);
});

test('Set-Get-Do can pause and resume the printer', async () => {
  const printer = createPrinter();
  await printer.receive('! U1 do "device.pause" ""\r\n' + LABEL);
  assert.equal(printer.status.waiting, 1);
  await printer.receive('! U1 setvar "device.unpause" ""\r\n');
  await printer.printing;
  assert.equal(printer.names().at(-1), 'label');
});

test('the texts and barcodes of a label are listed', () => {
  const list = (zpl) => fields(zpl).map(({ type, data }) => [type, data]);
  assert.deepEqual(fields('^XA^FX note^FO50,60^A0N,40,40^FDa_b, c~d^FS\n^FT10^BY3^BCN,80,Y^FD>:AB>8C>012^FS^XZ'), [
    { type: 'text', data: 'a_b, c', x: 50, y: 60 },
    { type: 'code128', data: 'AB\x1dC>12', x: 10, y: 0 },
  ]);
  assert.deepEqual(list('^xa^fo1,1^bqn,2,6^fdQA,https://x.y^fs^FO1,1^BQN,2,6^FDMM,Ahi^FS^xz'), [
    ['qrcode', 'https://x.y'],
    ['qrcode', 'hi'],
  ]);
  assert.deepEqual(list('^XA^BQN,2,6^FDD03048F,QA,ab^FS^BQN,2,6^FDD03048F,LM,N01,A1A,K亜,B0003a,b^FS^XZ'), [
    ['qrcode', 'ab'],
    ['qrcode', '011A亜a,b'],
  ]);
  assert.deepEqual(list('^XA^CI28^FO1,1^FH^FDCaf_C3_A9 _5E^FS^FO1,1^FH#^FD#41_42^FS^XZ'), [
    ['text', 'Café ^'],
    ['text', 'A_42'],
  ]);
  // Without ^CI28, a printer reads UTF-8 as other characters. A barcode has its bytes
  assert.deepEqual(list('^XA^FO1,1^FDCafé^FS^FO1,1^FH^FDCaf_C3_A9^FS^FO1,1^BQN,2,3^FDQA,é^FS^XZ'), [
    ['text', 'Caf├®'],
    ['text', 'Caf├®'],
    ['qrcode', 'é'],
  ]);
  assert.deepEqual(list('^XA^FO1,1^FB200,2^FDone\\&two^FS^FO1,1^SN007,1,Y^FS^FO1,1^GB9,9,9^FS^XZ'), [
    ['text', 'one\ntwo'],
    ['text', '007'],
  ]);
  assert.deepEqual(list('^XA^FO1,1^BEN^FD123^FS^FO2,2^FDno end^XZ^XA^FO1,1^FDnext^FS^XZ'), [
    ['ean13', '123'],
    ['text', 'no end'],
    ['text', 'next'],
  ]);
  // Without ^FS, a position moves the field, and data replaces what it had, as on the label
  assert.deepEqual(fields('^XA^FO1,1^A0N,30^FDa^FO2,2^FDb^FS^XZ'), [{ type: 'text', data: 'b', x: 2, y: 2 }]);
  // The commands of a field can also come before its position
  assert.deepEqual(fields('^XA^BY2^BCN,50^FO1,2^FD12^FS^FH^FT3,4^FD_41^FS^FB99,2^FO5,6^FDa\\&b^FS^XZ'), [
    { type: 'code128', data: '12', x: 1, y: 2 },
    { type: 'text', data: 'A', x: 3, y: 4 },
    { type: 'text', data: 'a\nb', x: 5, y: 6 },
  ]);
});

test('a ~ ends the data of a field like on the label, unless it is a code of ^FH or only text', async () => {
  const printer = createPrinter();
  const dataOf = (zpl) => fields(printer.commands.prefixes.clone().normalize(zpl).zpl).map(({ data }) => data);
  const url = '^XA^FO1,1^BQN,2,5^FDQA,http://x.example/~joe^FS^XZ';
  assert.deepEqual(dataOf(url), ['http://x.example/']);
  assert.deepEqual(dataOf(url.replace('^FD', '^FH^FD').replace('~', '_7E')), ['http://x.example/~joe']);
  assert.deepEqual(dataOf(`^CT+${url}`), ['http://x.example/~joe']);
  assert.deepEqual(dataOf('^CT+^XA^FDa~b+c^FS^XZ'), ['a~b']);
  // What looks like a command of a label is none after ~
  assert.deepEqual(fields('^XA^FO1,2^FDa ~fo3,4 ~fdb ~bc ~fs^FS^XZ'), [{ type: 'text', data: 'a ', x: 1, y: 2 }]);
});

test('the position of a field is in dots with each unit of ^MU', () => {
  const at = (zpl, density) => fields(`^XA${zpl}^FDx^FS^XZ`, density).map(({ x, y }) => [x, y]);
  for (const [density, millimeters, inches] of [
    ['6', [60, 30], [76, 190]],
    ['8', [80, 40], [102, 254]],
    ['12', [120, 60], [150, 375]],
    ['24', [240, 120], [300, 750]],
  ]) {
    assert.deepEqual(at('^FO10,5', density), [[10, 5]]);
    assert.deepEqual(at('^MUM^FO10,5', density), [millimeters]);
    assert.deepEqual(at('^MUI^FT.5,1.25^MUD', density), [inches]);
    const changing = '^MUM^FO10,5^FDx^FS^FO10,5^MUI^FDx^FS^FO.5,1.25^FDx^FS^mud^FO10,5';
    assert.deepEqual(at(changing, density), [millimeters, millimeters, inches, [10, 5]]);
  }
  assert.deepEqual(at('^MUM^FO12.5,12.5'), [[100, 100]]);
  assert.deepEqual(at('^MUD,150,300^FO10,5^FDx^FS^MUM^FO10,5^FDx^FS^MUD^FO10,5^FDx^FS^MUD,300,300^FO10,5', '12'), [
    [20, 10],
    [120, 60],
    [20, 10],
    [10, 5],
  ]);
});

// The size of each label in dots, and what the printer tells
async function printSizes(settings, zpl) {
  const printer = createPrinter(settings);
  await printer.receive(zpl);
  const labels = printer.log.filter(([event]) => event === 'label').map(([, label]) => label);
  return { labels, sizes: labels.map(({ image }) => pngSize(image)), messages: messages(printer), printer };
}
const sized = (commands) => LABEL.replace('^XA', `^XA${commands}`);

test('^LL sets the length on continuous paper, until another one does', async () => {
  const { sizes, messages: told } = await printSizes(
    {},
    `${sized('^MNN^LL400')}${LABEL}${sized('^LL601')}${sized('^MNY')}`
  );
  assert.deepEqual(sizes, [
    [812, 400],
    [812, 400],
    [812, 601],
    [812, 1218],
  ]);
  assert.deepEqual(told, []);
});

test('on paper with separate labels, ^LL only counts with Y, and a wrong length is told once', async () => {
  const { sizes, messages: told } = await printSizes(
    {},
    `${sized('^LL1200')}${sized('^LL400').repeat(2)}${sized('^LL400,Y')}${LABEL}`
  );
  assert.deepEqual(
    sizes.map(([, height]) => height),
    [1218, 1218, 1218, 400, 400]
  );
  assert.deepEqual(told, [
    'Not used: the paper has labels of 1218 dots. It counts on continuous paper (^MNN), or as ^LL400,Y',
  ]);
});

test('other paper in the settings undoes the size and the kind of paper that ZPL has set', async () => {
  const { printer } = await printSizes({}, sized('^MNN^LL400^PW400'));
  printer.configs.height = '2';
  printer.log.length = 0;
  await printer.receive(sized('^LL300'));
  assert.deepEqual(printer.names(), ['command', 'label']); // ^LL does not count
  assert.deepEqual(pngSize(printer.log[1][1].image), [812, 406]);
  assert.equal(await ask(printer, '! U1 getvar "ezpl.media_type"\r\n'), '"gap/notch"');
  assert.equal(await ask(printer, '! U1 getvar "ezpl.print_width"\r\n'), '"812"');
});

test('^LL after the first ^FS counts from the next label', async () => {
  const late = LABEL.replace('^XZ', '^LL300^XZ');
  const { sizes, messages: told } = await printSizes({}, `${sized('^MNN')}${late.repeat(2)}`);
  assert.deepEqual(
    sizes.map(([, height]) => height),
    [1218, 1218, 300]
  );
  assert.deepEqual(told, ['It counts from the next label, because it comes after the first ^FS']);
});

test('^PW cuts off what does not fit, also on the labels after it', async () => {
  const { labels, sizes, printer } = await printSizes({}, `${sized('^PW400')}${LABEL}`);
  assert.deepEqual(sizes, [
    [812, 1218],
    [812, 1218],
  ]);
  const [first, second] = labels;
  assert.deepEqual(second.image, first.image);
  assert.equal(second.zpl, LABEL.replace('^XA', '^XA^PW400')); // so that it prints the same elsewhere
  assert.equal(await ask(printer, '! U1 getvar "ezpl.print_width"\r\n'), '"400"');
});

test('labels can have the size that is in their ZPL', async () => {
  const zpl = `${sized('^PW609^LL406')}${LABEL}${sized('^MUI^PW2^LL1.5')}`;
  const { labels, sizes, printer } = await printSizes({ sizeFromZpl: true }, zpl);
  assert.deepEqual(sizes, [
    [609, 406],
    [609, 406],
    [406, 305],
  ]);
  assert.deepEqual([labels[0].width, labels[0].height], [3, 2]);
  assert.match(await ask(printer, '~HS'), /^\x02030,0,0,0305,/);
  assert.equal(await ask(printer, '! U1 getvar "zpl.label_length"\r\n'), '"305"');
  assert.match(await ask(printer, '^XA^HH^XZ'), /406 +PRINT WIDTH\r\n +305 +LABEL LENGTH[^]*812 8\/MM FULL/);

  Object.assign(printer.configs, { width: '2', height: '1' }); // other paper
  printer.log.length = 0;
  await printer.receive(LABEL);
  assert.deepEqual(pngSize(printer.log[0][1].image), [406, 203]);
});

test('a size is exact at every density, and not larger than a printer allows', async () => {
  const last = async (density, commands) => {
    const { sizes } = await printSizes({ density, sizeFromZpl: true }, sized(commands));
    return sizes[0];
  };
  assert.deepEqual(await last('6', '^PW301^LL199'), [301, 199]);
  assert.deepEqual(await last('12', '^PW607^LL301'), [607, 301]);
  assert.deepEqual(await last('24', '^PW603^LL1201'), [603, 1201]);
  assert.deepEqual(await last('8', '^PW99999^LL32000'), [3045, 7917]);
});

test('a format that only changes the size tells what it does', async () => {
  const { messages: told } = await printSizes({}, '^XA^MNN^PW600^LL400^XZ');
  assert.deepEqual(told, [
    'The paper is now continuous',
    'The print width is now 600 dots',
    'The label length is now 400 dots',
  ]);
});

test('fields that embed each other do not get longer than a field can be', async () => {
  const fields = Array.from({ length: 40 }, (_, i) => `^FN${i + 2}^FE#^FD#${i + 1}##${i + 1}#^FS`).join('');
  const { zpl } = new Storage().process(`^XA^FN1^FDabcdefgh^FS${fields}^FO9,9^FE#^FD#41#^FS^XZ`);
  assert.equal(/\^FO9,9\^FD([a-h]+)\^FS/.exec(zpl)[1].length, 3072);
});

test('a port that does not exist is reported', async () => {
  const printer = createPrinter({ port: '70000' });
  const errors = [];
  printer.on('server-error', (err) => errors.push(err.message));
  const message = await printer.start();
  assert.match(message, /port/i);
  assert.deepEqual(errors, [message]);
  assert.equal(printer.running, false);
});

// The online demo downloads the renderer. In a process of its own, because there can be only one copy.
test('the renderer can be loaded again after that has failed', async () => {
  const script = `
    const labelize = require('./labelize');
    const { readLabelize } = labelize;
    let calls = 0;
    labelize.readLabelize = () => (++calls === 1 ? Promise.reject(new Error('No connection')) : readLabelize());
    const { render } = require('./render');
    const draw = () => render('${LABEL}', { density: '8', width: '2', height: '1', unit: '1' });
    draw().then(() => 'printed', (err) => err.message).then(async (first) => {
      console.log(first, (await draw()).length > 100, calls);
    });`;
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..') });
  assert.equal(stdout, 'No connection true 2\n');
});
