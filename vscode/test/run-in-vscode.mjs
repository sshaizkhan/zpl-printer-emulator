/**
 * Runs suite.js in VS Code, with the built extension. It downloads VS Code, unless VSCODE_PATH is the path of one.
 * VSCODE_VERSION is the version to download, and the newest one without it.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const { VSCODE_PATH, VSCODE_VERSION } = process.env;
const folder = mkdtempSync(path.join(tmpdir(), 'zpl-vscode-')); // short, because sockets need a short path

try {
  await runTests({
    ...(VSCODE_PATH ? { vscodeExecutablePath: VSCODE_PATH } : { version: VSCODE_VERSION || 'stable' }),
    extensionDevelopmentPath: file('..'),
    extensionTestsPath: file('suite.js'),
    launchArgs: [
      file('labels'),
      `--user-data-dir=${path.join(folder, 'user')}`,
      `--extensions-dir=${path.join(folder, 'extensions')}`,
      '--disable-extensions',
      '--disable-workspace-trust',
      '--skip-welcome',
      ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []),
    ],
  });
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
