const { test } = require('node:test');
const assert = require('node:assert/strict');
const { VirtualPrinter, defaults, describeFaults, findProfile, profiles, readEnvironment } = require('..');
const { errors, status } = require('../flags.json');

const create = (id, configs) =>
  new VirtualPrinter({ ...defaults, ...findProfile(id).settings, profile: id, ...configs });

async function reply(printer, command) {
  let text = '';
  await printer.receive(command, (response) => (text += response));
  return text;
}

test('each profile is complete, and only changes what a profile may change', () => {
  const reasons = [...status, ...errors].filter(({ holds }) => holds).map(({ key }) => describeFaults([key]));
  assert.equal(new Set(profiles.map(({ id }) => id)).size, profiles.length);
  for (const { id, revision, name, settings, silent, verified, source } of profiles) {
    assert.match(id, /^[a-z0-9-]+$/);
    assert.ok(Number.isInteger(revision) && revision > 0 && name);
    // A serial number belongs to one printer
    assert.deepEqual(Object.keys(settings).sort(), ['density', 'firmware', 'model']);
    assert.ok(['6', '8', '12', '24'].includes(settings.density));
    for (const [command, list] of Object.entries(silent)) {
      assert.ok(['~HS', '~HQES'].includes(command));
      assert.ok(list.every((reason) => reasons.includes(reason)));
    }
    assert.equal(typeof verified, 'boolean');
    if (verified || Object.keys(silent).length) assert.match(source, /^https:/);
  }
  for (const [key, value] of Object.entries(findProfile(defaults.profile).settings)) assert.equal(defaults[key], value);
});

test('all replies and the image agree with the profile', async () => {
  const printer = create('generic-300dpi');
  const { model, firmware } = findProfile('generic-300dpi').settings;
  const images = [];
  printer.on('label', ({ image }) => images.push(image.readUInt32BE(16)));
  assert.match(await reply(printer, '~HI'), new RegExp(`${model},${firmware},12,`));
  assert.match(await reply(printer, '^XA^HH^XZ'), /12\/MM/);
  assert.equal(await reply(printer, '! U1 getvar "head.resolution.in_dpi"\r\n'), '"300"');
  await printer.receive('^XA^FO9,9^FDa^FS^XZ');
  assert.deepEqual(images, [1200]);
});

test('a profile can leave ~HS without an answer during a fault, and nothing else', async () => {
  const silent = create('silent-status');
  const generic = create('generic');
  assert.match(await reply(silent, '~HS'), /^\x02030,0/);
  for (const fault of ['zplPaperOut', 'zplHeadOpen', 'hqesRibbonOut']) {
    for (const printer of [silent, generic]) Object.assign(printer.configs, { [fault]: true });
    assert.equal(await reply(silent, '~HS'), '');
    assert.match(await reply(silent, '~HI'), /ZPL-EMULATOR/);
    assert.match(await reply(silent, '~HQES'), /PRINTER STATUS/);
    assert.match(await reply(generic, '~HS'), /^\x02030/);
    for (const printer of [silent, generic]) Object.assign(printer.configs, { [fault]: false });
  }
  silent.refill(0);
  assert.equal(await reply(silent, '~HS'), '');
  silent.refill(null);
  Object.assign(silent.configs, { zplPrinterPaused: true });
  assert.match(await reply(silent, '~HS'), /^\x02030,0,1/);
});

test('environment variables: a profile, a roll, and settings that count more', () => {
  const env = { PROFILE: 'generic-300dpi', MODEL: 'MINE', ROLL_SIZE: '20' };
  const settings = readEnvironment(env, defaults);
  const { profile, model, density, rollSize, labelsLeft } = settings;
  assert.deepEqual([profile, model, density, rollSize, labelsLeft], ['generic-300dpi', 'MINE', '12', '20', '20']);
  assert.throws(() => readEnvironment({ PROFILE: 'none' }, defaults), /There is no profile none/);
});
