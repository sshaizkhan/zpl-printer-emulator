import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));
const core = fileURLToPath(new URL('../../core', import.meta.url));
const server = 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: { alias: { '@core': core } }, // the label designer and the list of faults
  server: {
    port: 3000,
    proxy: { '/api': server, '/socket.io': { target: server, ws: true } },
    fs: { allow: ['.', core] },
  },
});
