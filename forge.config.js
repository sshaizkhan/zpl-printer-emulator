const path = require('path');
const { execSync } = require('child_process');
const fs = require('fs');
const { version } = require('./package.json');

const icon = (file) => path.join(__dirname, 'icons', file);

// The desktop app does not need these
const ignore = [
  /^\/(\.github|LICENSE|action|action\.yml|browser-tests|coverage|docs|dotnet-client|examples|fixtures|java-client|js-client|licenses|mcp-server|python-client|scripts|site|stored-files|templates|vscode|waiting-labels)($|\/)/,
  /^\/(core|web\/server)\/(node_modules|test|config\.json|stored-files|waiting-labels)($|\/)/,
  /\.test\.js$/,
  /^\/web\/(node_modules|package)/,
  /^\/web\/client\/(?!dist($|\/))/,
];

// The window shows the web interface
function buildWebClient() {
  const cwd = path.join(__dirname, 'web', 'client');
  const run = (command) => execSync(command, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });
  if (!fs.existsSync(path.join(cwd, 'node_modules'))) run('npm ci');
  run('npm run build');
}

module.exports = {
  hooks: { generateAssets: async () => buildWebClient() },
  packagerConfig: {
    name: 'ZPL Printer',
    executableName: 'zpl-printer',
    icon: icon('icon'), // .ico or .icns
    ignore,
    extraResource: ['LICENSE', 'licenses'], // where they can be opened
  },
  makers: [
    {
      name: '@rabbitholesyndrome/electron-forge-maker-portable',
      platforms: ['win32'],
      config: { portable: { artifactName: '${name}-portable-${version}.exe' } },
    },
    {
      name: '@electron-forge/maker-squirrel',
      platforms: ['win32'],
      config: (arch) => ({
        name: 'zpl-printer',
        exe: 'zpl-printer.exe',
        iconUrl: 'https://github.com/sshaizkhan/zpl-printer-emulator/tree/master',
        noMsi: true,
        setupExe: `zpl-printer-${version}-win32-${arch}-setup.exe`,
        setupIcon: icon('icon.ico'),
      }),
    },
    { name: '@electron-forge/maker-zip', platforms: ['darwin', 'linux'] },
    { name: '@electron-forge/maker-deb', config: { icon: { scalable: icon('icon.svg') } } },
    { name: '@electron-forge/maker-rpm', config: { icon: { scalable: icon('icon.svg') } } },
    {
      name: '@pengx17/electron-forge-maker-appimage',
      platforms: ['linux'],
      config: { icons: [{ file: icon('512x512.png'), size: 512 }] }, // otherwise it takes the one of Electron
    },
  ],
  publishers: [
    {
      name: '@electron-forge/publisher-github',
      config: { repository: { owner: 'sshaizkhan', name: 'zpl-printer-emulator' }, prerelease: false, draft: true },
    },
  ],
};
