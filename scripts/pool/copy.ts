// A private copy of BSC testnet with our test pool's approval service and 0xbow's relayer beside it.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { generatePrivateKey } from 'viem/accounts';
import { connect, load, networks, type PoolDeployment } from '../lib/networks.ts';

const port = 18755, test = networks['bsc-testnet']!, root = new URL('../../', import.meta.url);
export const ANVIL = `http://127.0.0.1:${port}`, copy = { ...test, name: 'local', rpcUrl: ANVIL }, d = load<PoolDeployment>('bsc-testnet.pool')!;
export async function start(running: ChildProcess[]) {
  running.push(spawn('anvil', ['--port', String(port), '--silent', '--fork-url', process.env.RPC_URL ?? test.rpcUrl, '--chain-id', '97', '--block-time', '1'], { stdio: 'ignore' }));
  const { pub } = connect(copy, generatePrivateKey());
  for (let i = 0; !(await pub.getBlockNumber().catch(() => null)); i++) { if (i > 40) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 250)); }
  // Public RPC servers delete old events. Our server keeps the pool's, so the copy starts from those instead of asking for each block.
  const kept = await (await fetch('https://outis-testnet.fly.dev/pool/asp/logs')).json() as { to: string; logs: unknown[] }, events = new URL('build/pool-test.json', root).pathname;
  mkdirSync(new URL('build', root), { recursive: true });
  writeFileSync(events, JSON.stringify({ contracts: [d.aspRegistryAddress, d.poolAddress, d.entrypointAddress, d.keystoreAddress, d.relayAddress], cursor: String(BigInt(kept.to) + 1n), logs: kept.logs }));
  running.push(spawn('npx', ['tsx', 'scripts/pool/services.ts', 'bsc-testnet'], { cwd: root, detached: true, env: { ...process.env, RPC_URL: ANVIL, SCAN_MS: '1000', POOL_EVENTS: events }, stdio: ['ignore', 'inherit', 'inherit'] }));
  for (let i = 0; !(await fetch(`${d.aspUrl}/health`).then((r) => r.ok).catch(() => false)) || !(await fetch(d.relayerUrl).catch(() => null)); i++) { if (i > 120) throw new Error('The pool services did not start'); await new Promise((r) => setTimeout(r, 500)); }
  return pub;
}
export function stop(running: ChildProcess[]) { for (const p of running) try { p.kill('SIGKILL'); if (p.spawnargs.includes('tsx')) process.kill(-p.pid!); } catch { /* already gone */ } }
