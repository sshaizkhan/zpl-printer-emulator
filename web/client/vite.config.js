import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, mergeConfig } from 'vite';
import demo from './vite.demo.js';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));
const core = fileURLToPath(new URL('../../core', import.meta.url));
const server = 'http://localhost:4000';

// The designer shares this file with the printer, which needs CommonJS on Node.js 18
const sharedTokens = {
  name: 'shared-tokens',
  transform: (code, id) =>
    id.endsWith('/core/tokens.js') ? { code: code.replace('module.exports =', 'export'), map: null } : null, // the same lines
};

const config = {
  plugins: [react(), sharedTokens],
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: { alias: { '@core': core } }, // the label designer and the list of faults
  build: { chunkSizeWarningLimit: 1000 }, // kB. It comes from a server nearby.
  server: {
    port: 3000,
    // As objects, these keep the header Host, which the server compares with Origin when it has a password
    proxy: { '/api': { target: server }, '/socket.io': { target: server, ws: true } },
    fs: { allow: ['.', core] },
  },
};

export default defineConfig(({ mode }) => (mode === 'demo' ? mergeConfig(config, demo) : config));
