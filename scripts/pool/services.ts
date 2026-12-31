// Runs our approval service and 0xbow's relayer for our test pool. Usage: pnpm pool:services <network>
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { startApprovals } from '@outis/approvals';
import { deriveSeed } from '@outis/core';
import { connect, env, load, pickNetwork, type PoolDeployment } from '../lib/networks.ts';

const n = pickNetwork(), d = load<PoolDeployment>(`${n.name}.pool`);
if (!d || d.official) throw new Error('There is no test pool on this network.');
const vendor = new URL('../../vendor/privacy-pools/packages/', import.meta.url), data = new URL('../../data/', import.meta.url);
mkdirSync(data, { recursive: true });
const config = new URL(`relayer-${n.name}.json`, data);
writeFileSync(config, JSON.stringify({ chains: { evm: [{
  id: n.chainId, name: n.name, rpc_url: n.rpcUrl, entrypoint_contract: d.entrypointAddress, relay_contract: d.relayAddress, pool_vault_contract: d.poolAddress,
  fee_receiver_address: privateKeyToAccount(env('RELAYER_KEY')).address, signer_private_key: env('RELAYER_KEY'), flat_fee_amount: '0', quote_expiration_ms: 120_000,
  native_currency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
  supported_assets: [{ address: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', ticker: 'BNB', quoter: 'Native', fee_bps: '0', decimals: 18 }],
}] } }), { mode: 0o600 });
// The relayer runs 0xbow's code, so it gets its own key and none of ours.
const { OPERATOR_KEY: _o, NOTE_SIGNING_KEY: _n, POSTMAN_KEY: _p, RELAYER_KEY: _r, NEARAI_API_KEY: _a, STRIPE_SECRET_KEY: _s, ZCASH_VIEWING_KEY: _z, ...clean } = process.env;
const run = (name: string, cwd: string, args: string[], extra: Record<string, string>) => {
  const p = spawn('node', args, { cwd: new URL(cwd, vendor), env: { ...clean, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [p.stdout, p.stderr]) s.on('data', (b) => process.stdout.write(String(b).replace(/^/gm, `[${name}] `)));
  p.on('exit', (c) => { console.error(`${name} stopped (${c})`); stop(1); });
  return p;
};
let stopping = false;
const children = [
  run('relayer', 'relayer/relayer/', ['dist/main.js'], { CONFIG_PATH: config.pathname, PORT: '3000', ALLOW_MOCK_RATE_PROVIDER: 'true', RELAYER_ALERTS_DISABLED: 'true', LOG_LEVEL: 'warn' }),
];
const { pub, wallet } = connect(n, env('POSTMAN_KEY'));
await startApprovals({ pub, wallet, registry: d.aspRegistryAddress, fromBlock: BigInt(d.fromBlock), port: 3001, scanMs: Number(process.env.SCAN_MS ?? 5000),
  contracts: [d.poolAddress, d.entrypointAddress, d.keystoreAddress, d.relayAddress], old: n.historyRpcUrl ? connect({ ...n, rpcUrl: n.historyRpcUrl }, env('POSTMAN_KEY')).pub : undefined, file: process.env.POOL_EVENTS ?? (n.name === 'local' ? undefined : new URL(`pool-events-${n.name}.json`, data).pathname), // the local chain starts over every time
  viewingKey: `0x${deriveSeed(env('POSTMAN_KEY').slice(2), 'approval viewing key')}`, log: (m) => console.log(`[approvals] ${m}`) });
console.log('[approvals] ready');
function stop(code: number) { if (stopping) return; stopping = true; children.forEach((c) => c.kill()); process.exit(code); }
process.on('SIGINT', () => stop(0)); process.on('SIGTERM', () => stop(0));
