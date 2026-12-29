const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { addToAppMenu } = require('./app-menu');

const icon = path.join(__dirname, '../icons/512x512.png');

function setUp(t) {
  const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-menu-'));
  t.after(() => fs.rmSync(dataFolder, { recursive: true, force: true }));
  const entry = path.join(dataFolder, 'applications/zpl-printer-appimage.desktop');
  const add = (options) =>
    addToAppMenu({ appImage: '/apps/ZPL.AppImage', name: 'ZPL Printer', dataFolder, ...options });
  return { dataFolder, entry, add, lines: () => fs.readFileSync(entry, 'utf8').split('\n') };
}

test('the entry has the icon, and belongs to the window', (t) => {
  const { dataFolder, add, lines } = setUp(t);
  add();
  const copy = path.join(dataFolder, 'icons/hicolor/512x512/apps/zpl-printer-appimage.png');
  assert.deepEqual(fs.readFileSync(copy), fs.readFileSync(icon));
  assert.equal(lines()[0], '[Desktop Entry]');
  assert.ok(lines().includes(`Icon=${copy}`));
  assert.ok(lines().includes('StartupWMClass=ZPL Printer'));
  assert.ok(lines().includes('Exec="/apps/ZPL.AppImage"'));
  assert.ok(lines().includes('TryExec=/apps/ZPL.AppImage')); // hides it when the file is deleted
});

test('special characters of the path are escaped', (t) => {
  const { add, lines } = setUp(t);
  add({ appImage: '/my apps/100% $a`b"c\\d.AppImage' });
  assert.ok(lines().includes('Exec="/my apps/100%% \\\\$a\\\\`b\\\\"c\\\\\\\\d.AppImage"'));
  assert.ok(lines().includes('TryExec=/my apps/100% $a`b"c\\\\d.AppImage'));
});

test('the options of the start are kept', (t) => {
  const { add, lines } = setUp(t);
  add({ options: ['--no-sandbox'] });
  assert.ok(lines().includes('Exec="/apps/ZPL.AppImage" --no-sandbox'));
});

test('a new version at another path replaces the entry, and the same one leaves it', (t) => {
  const { entry, add, lines } = setUp(t);
  add();
  const old = new Date(2020, 0, 1);
  fs.utimesSync(entry, old, old);
  add();
  assert.equal(fs.statSync(entry).mtimeMs, old.getTime());
  add({ appImage: '/apps/ZPL-2.AppImage' });
  assert.ok(lines().includes('TryExec=/apps/ZPL-2.AppImage'));
});

test('an entry that cannot be read does not matter', (t) => {
  const { dataFolder, add, lines } = setUp(t);
  const folder = path.join(dataFolder, 'applications');
  fs.mkdirSync(path.join(folder, 'folder.desktop'), { recursive: true });
  if (process.platform !== 'win32') fs.symlinkSync('/removed/app.desktop', path.join(folder, 'removed.desktop'));
  add();
  assert.ok(lines().includes('TryExec=/apps/ZPL.AppImage'));
});

test('an AppImage that a tool has added to the menu gets no second entry', (t) => {
  const { dataFolder, entry, add } = setUp(t);
  fs.mkdirSync(path.join(dataFolder, 'applications'));
  fs.writeFileSync(path.join(dataFolder, 'applications/tool.desktop'), '[Desktop Entry]\nExec=/apps/ZPL.AppImage %U\n');
  add();
  assert.equal(fs.existsSync(entry), false);
});
