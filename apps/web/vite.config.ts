import react from '@vitejs/plugin-react';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import { nymWorker } from './nym-worker.ts';

// The browser itself refuses any connection outside this list, whatever the code tries.
// Nym needs wss: to reach its entry gateways, and its own directory server.
const csp = ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval' blob:", "worker-src 'self' blob: data:", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self' data: blob: wss: https://validator.nymtech.net", "base-uri 'none'", "form-action 'none'", "object-src 'none'"].join('; ');
const policy: Plugin = { name: 'csp', transformIndexHtml: { order: 'post', handler: (html, c) =>
  html.replace('<!--csp-->', c.server || process.env.VITE_DIRECT === '1' ? '' : `<meta http-equiv="Content-Security-Policy" content="${csp}" />`) } };

// The app needs to start another mixnet tunnel when one is slow or dies. src/tunnel.ts explains how.
const nymTunnel = createRequire(import.meta.url).resolve('@nymproject/mix-tunnel/package.json').replace(/package\.json$/, 'dist/esm/index.js');

// Compressed once here, so the small server does not have to do it for every visitor.
let out = '';
const compress: Plugin = { name: 'compress', apply: 'build', configResolved(c) { out = c.build.outDir.startsWith('/') ? c.build.outDir : join(c.root, c.build.outDir); }, closeBundle() {
  for (const f of readdirSync(out, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(js|css|html|json|wasm|zkey|svg)$/.test(f) || f === 'config.json') continue; // the server fills in config.json
    const b = readFileSync(join(out, f)), small = brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_LGWIN]: 24 } });
    if (small.length < b.length * 0.9) writeFileSync(join(out, `${f}.br`), small);
  }
} };

export default defineConfig({
  plugins: [react(), policy, nymWorker(nymTunnel), compress],
  define: { global: 'globalThis' },
  resolve: { alias: [{ find: /^buffer$/, replacement: 'buffer/' }, { find: /^@nymproject\/mix-tunnel$/, replacement: fileURLToPath(new URL('src/tunnel.ts', import.meta.url)) }] },
  optimizeDeps: { exclude: ['@nymproject/mix-fetch'] },
  worker: { format: 'es' },
  build: { target: 'es2023', chunkSizeWarningLimit: 20_000 },
  server: { port: 5173, strictPort: true },
});
