// Unpacks the Nym client for the web build. Its package holds the worker as text inside text: 18 MB that hardly compress, and
// loads all of it again for every tunnel. This writes the same worker and the same WebAssembly as two ordinary files, which
// come to 2 MB, are cached, and compile while they download.
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const ID = 'virtual:nym-worker', START = "createBase64WorkerFactory('", WASM = "_loadWasmModule(0, null, '";
const cut = (s: string, start: string) => { const a = s.indexOf(start) + start.length, b = s.indexOf("'", a); if (a < start.length || b < 0 || s.indexOf(start, b) >= 0) throw new Error('The Nym client is packed differently now. Update apps/web/nym-worker.ts.'); return [a, b] as const; };
export function nymWorker(file: string): Plugin {
  let build = false;
  return {
    name: 'nym-worker', configResolved(c) { build = c.command === 'build'; },
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    load(id) {
      if (id !== `\0${ID}`) return;
      if (!build) return 'export const worker = "", wasm = "";'; // `pnpm web` connects directly
      const packed = readFileSync(file, 'utf8'), source = Buffer.from(packed.slice(...cut(packed, START)), 'base64').toString(), [a, b] = cut(source, WASM);
      const bytes = Buffer.from(source.slice(a, b), 'base64');
      if (bytes.readUInt32LE(0) !== 0x6d736100) throw new Error('The Nym client no longer holds WebAssembly where expected.');
      const wasm = this.emitFile({ type: 'asset', name: 'nym.wasm', source: bytes });
      const worker = this.emitFile({ type: 'asset', name: 'nym-worker.js', source: `${source.slice(0, a - "null, '".length)}self.NYM_WASM, null${source.slice(b + 1)}`.replace(/\n\/\/# sourceMappingURL=.*/, '') });
      return `export const worker = import.meta.ROLLUP_FILE_URL_${worker}, wasm = import.meta.ROLLUP_FILE_URL_${wasm};`;
    },
  };
}
