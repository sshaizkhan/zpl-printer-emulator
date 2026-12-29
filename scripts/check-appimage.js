// Checks that the AppImage has the icon of the app, and not the one of Electron.
// Usage: node scripts/check-appimage.js (on Linux x64, after `yarn make`)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const make = path.join(__dirname, '../out/make');
const files = fs.readdirSync(make).filter((file) => file.endsWith('.AppImage'));
assert.equal(files.length, 1, `One AppImage in ${make}, not ${files.length}`);

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-appimage-'));
try {
  execFileSync(path.join(make, files[0]), ['--appimage-extract'], { cwd: folder, stdio: 'ignore' });
  const icon = fs.readFileSync(path.join(__dirname, '../icons/512x512.png'));
  // The menu entry uses the first one, and file managers the second one
  for (const name of ['zpl-printer.png', '.DirIcon']) {
    assert.ok(fs.readFileSync(path.join(folder, 'squashfs-root', name)).equals(icon), `${name} is another icon`);
  }
  console.log(`${files[0]} has the icon of the app`);
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
