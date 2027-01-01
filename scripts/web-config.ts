// Writes the web app's public files: settings for one network, circuit files and pool circuit files.
// Usage: pnpm web:config <network> [public gateway URL]
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { DEFAULT_CIRCUIT_MANIFEST } from '@0xbow/privacy-pools-v2-sdk';
import { POOL_CIRCUITS } from '@outis/pool';
import { load, pickNetwork, type Deployment, type PoolDeployment } from './lib/networks.ts';
interface Run { steps: { step: string; tx?: string }[] }
const n = pickNetwork(), d = load<Deployment>(n.name), pool = process.env.NO_POOL ? null : load<PoolDeployment>(`${n.name}.pool`), gatewayUrl = (process.argv[3] ?? process.env.PUBLIC_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
if (!d) throw new Error(`Deploy to ${n.name} first.`);
const out = new URL('../apps/web/public/', import.meta.url), root = new URL('../', import.meta.url);
for (const x of ['circuits/', 'pool-circuits/']) mkdirSync(new URL(x, out), { recursive: true });
for (const c of ['issue', 'spend', 'split', 'exit']) for (const e of ['wasm', 'zkey', 'vk.json']) copyFileSync(new URL(`circuits/keys/${c}.${e}`, root), new URL(`circuits/${c}.${e}`, out));
if (pool) for (const c of POOL_CIRCUITS) {
  const m = DEFAULT_CIRCUIT_MANIFEST[c] as unknown as Record<string, string>, from = new URL(`vendor/pool-circuits/${c}/`, root);
  for (const [k, f] of [['wasm', `${c}_js/${c}.wasm`], ['provingKey', 'groth16_pkey.zkey'], ['verificationKey', 'groth16_vkey.json']] as const) copyFileSync(new URL(f, from), new URL(`pool-circuits/${m[k]}`, out));
}
// The test pool's services sit behind the gateway, so one public host is enough. The official ones are used directly.
const poolConfig = pool && (pool.official ? pool : { ...pool, aspUrl: `${gatewayUrl}/pool/asp`, relayerUrl: `${gatewayUrl}/pool/relayer` });
// Transactions from the last live runs, for the first screen.
const run = load<Run>(`${n.name}.run`), zec = load<Run>(`${n.name}.zec`), hash = (r: Run | null, step: string) => r?.steps.find((s) => s.step === step)?.tx;
const proof = d.testToken ? [
  ['BNB went into Privacy Pools', hash(run, 'Deposited BNB into Privacy Pools')], ['It came out at a fresh address', hash(run, 'Withdrew privately to a fresh address')], ['Shielded ZEC became a balance', hash(zec, 'The gateway made the deposit on BNB Chain')],
  ['Someone tried to withdraw money they had spent', hash(run, 'Tried to cash out an already spent balance')], ['The contract stopped it', hash(run, 'The gateway cancelled it')], ['The rest was paid out in full', hash(run, 'Walked away with the exact remainder')],
].filter((x) => x[1]).map(([what, hash]) => ({ what, hash })) : [];
writeFileSync(new URL('config.json', out), JSON.stringify({ network: n.name, chainId: n.chainId, rpcUrl: n.publicRpcUrl!, explorer: n.explorer, vault: d.vault, funder: d.funder, swapRouter: n.swapRouter,
  token: d.token, testToken: d.testToken, window: d.window, gatewayUrl, pool: poolConfig, proof, faucet: n.chainId === 97 ? 'https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/' : null }, null, 2) + '\n');
console.log(`Web app is set up for ${n.name}, gateway ${gatewayUrl}`);
process.exit(0);
