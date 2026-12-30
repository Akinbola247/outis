// Runs everything one network needs: the gateway, which also serves the web app, and on testnet our pool's services.
// Usage: pnpm start <network>
import { spawn } from 'node:child_process';
import { load, pickNetwork, type PoolDeployment } from './lib/networks.ts';

const n = pickNetwork(), root = new URL('../', import.meta.url), pool = load<PoolDeployment>(`${n.name}.pool`);
if (!load(n.name)) throw new Error(`Nothing is deployed on ${n.name} yet. Run: pnpm launch ${n.name} <https://your-gateway-host>`);
const run = (args: string[]) => {
  const p = spawn('node', ['--import', 'tsx', ...args], { cwd: root, stdio: 'inherit', env: { ...process.env, OUTIS_NETWORK: n.name } });
  p.on('exit', (c) => { if (!stopping) { console.error(`${args[0]} stopped (${c}). Stopping the rest.`); stop(1); } });
  return p;
};
let stopping = false;
const all = [run(['apps/gateway/src/main.ts']), ...(pool && !pool.official ? [run(['scripts/pool/services.ts', n.name])] : [])];
// Finding good mixnet exits only saves people time, so the rest carries on without it. It needs none of our keys.
const home = process.env.PUBLIC_URL?.replace(/\/$/, '');
if (home?.startsWith('https://')) all.push(spawn('node', ['--import', 'tsx', 'scripts/nym/exits.ts', home, new URL('data/nym-exits.json', root).pathname], { cwd: root, stdio: 'inherit', env: { PATH: process.env.PATH, HOME: process.env.HOME } }));
function stop(code: number) { stopping = true; all.forEach((p) => p.kill('SIGTERM')); setTimeout(() => process.exit(code), 1500); }
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => stop(0));
