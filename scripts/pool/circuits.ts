// Downloads the pool's circuit files from IPFS and checks them against the SDK's pinned hashes.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_CIRCUIT_MANIFEST } from '@0xbow/privacy-pools-v2-sdk';
import { POOL_CIRCUITS } from '@outis/pool';
const root = new URL('../../vendor/pool-circuits/', import.meta.url), gateways = (process.env.IPFS_GATEWAYS ?? 'https://ipfs.io/ipfs,https://dweb.link/ipfs,https://gateway.pinata.cloud/ipfs').split(',');
const sum = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
await Promise.all(POOL_CIRCUITS.flatMap((c) => {
  const m = DEFAULT_CIRCUIT_MANIFEST[c] as unknown as Record<string, string>;
  return ([[`${c}/${c}_js/${c}.wasm`, 'wasm'], [`${c}/groth16_pkey.zkey`, 'provingKey'], [`${c}/groth16_vkey.json`, 'verificationKey']] as const).map(async ([path, k]) => {
    const to = new URL(path, root), want = m[`${k}Sha256`]!.replace(/^0x/, '');
    if (existsSync(to) && sum(readFileSync(to)) === want) return;
    for (const g of gateways) {
      try {
        const bytes = new Uint8Array(await (await fetch(`${g}/${m[k]}`, { signal: AbortSignal.timeout(90_000) })).arrayBuffer());
        if (sum(bytes) !== want) continue;
        mkdirSync(new URL('.', to), { recursive: true }); writeFileSync(to, bytes);
        console.log(`${path} ${(bytes.length / 1e6).toFixed(1)} MB`); return;
      } catch { /* next gateway */ }
    }
    throw new Error(`Could not download ${path}.`);
  });
}));
