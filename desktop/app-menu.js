/**
 * Adds an AppImage to the menu of a Linux desktop, which a .deb or .rpm does when it is installed. GNOME and others take
 * the icon of a running app from its menu entry, and ignore the one of its window.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ID = 'zpl-printer-appimage'; // not the name in the .deb and .rpm, whose entry it would replace
const ICON = path.join(__dirname, '../icons/512x512.png');

// See "The Exec key" and "Possible value types" of the Desktop Entry Specification
const escapeValue = (text) => text.replace(/\\/g, '\\\\');
const quoteForExec = (text) => escapeValue(`"${text.replace(/["`$\\]/g, '\\$&')}"`).replace(/%/g, '%%');

function writeIfChanged(file, content) {
  if (fs.existsSync(file) && fs.readFileSync(file).equals(content)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/** Whether another entry starts this file, such as one of AppImageLauncher or Gear Lever. */
function isInMenu(folder, appImage) {
  if (!fs.existsSync(folder)) return false;
  return fs
    .readdirSync(folder)
    .filter((file) => file.endsWith('.desktop') && file !== `${ID}.desktop`)
    .some((file) => {
      try {
        return fs.readFileSync(path.join(folder, file), 'utf8').includes(appImage);
      } catch {
        return false; // such as a link to an app that was removed
      }
    });
}

/** appImage: the path of the file. name: what the window has as its class. options: for its next start. */
function addToAppMenu({
  appImage,
  name,
  options = [],
  dataFolder = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'),
}) {
  const folder = path.join(dataFolder, 'applications');
  if (isInMenu(folder, appImage)) return;
  const icon = path.join(dataFolder, `icons/hicolor/512x512/apps/${ID}.png`);
  const entry = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    `Exec=${[quoteForExec(appImage), ...options].join(' ')}`,
    `TryExec=${escapeValue(appImage)}`, // without the file, the menu does not show the entry
    `Icon=${escapeValue(icon)}`,
    `StartupWMClass=${name}`,
    'Categories=Utility;',
    '',
  ].join('\n');
  writeIfChanged(icon, fs.readFileSync(ICON));
  writeIfChanged(path.join(folder, `${ID}.desktop`), Buffer.from(entry));
}

module.exports = { addToAppMenu };
