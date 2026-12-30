// Loads the circuit files from this repository. Server and script use only.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Artifacts, Circuit } from './prove.ts';
const at = (f: string) => fileURLToPath(new URL(`../../../circuits/keys/${f}`, import.meta.url));
const vks = new Map<Circuit, Promise<object>>();
export const nodeArtifacts: Artifacts = {
  wasm: async (c) => at(`${c}.wasm`),
  zkey: async (c) => at(`${c}.zkey`),
  vk: (c) => {
    if (!vks.has(c)) vks.set(c, readFile(at(`${c}.vk.json`), 'utf8').then(JSON.parse));
    return vks.get(c)!;
  },
};
