// Puts Outis on a network, from an empty checkout to a built app. Safe to run again: finished steps are skipped.
// Usage: pnpm launch <bsc-testnet|bsc-mainnet> <https://your-gateway-host>
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { load, pickNetwork } from './lib/networks.ts';

const n = pickNetwork(), url = process.argv[3];
if (!url?.startsWith('https://') && n.name !== 'local') throw new Error('Give the public https:// address of the gateway. The mixnet cannot reach anything else.');
const root = new URL('../', import.meta.url), has = (p: string) => existsSync(new URL(p, root));
const run = (what: string, needed: boolean, ...cmd: string[]) => {
  console.log(`\n── ${what}${needed ? '' : ': already done'}`);
  if (needed && spawnSync(cmd[0]!, cmd.slice(1), { cwd: root, stdio: 'inherit' }).status !== 0) { console.error(`\nStopped at: ${what}. Fix it and run the same command again.`); process.exit(1); }
};
run('Service keys', true, 'pnpm', 'keys');
run('Contracts: build and test', true, 'forge', 'test', '--root', 'contracts');
run('Outis contracts', !load(n.name), 'pnpm', 'deploy:outis', n.name);
if (!n.officialPool) run('Privacy Pools code (test copy)', !has('vendor/privacy-pools/packages/relayer/relayer/dist/main.js'), 'pnpm', 'pool:fetch');
run('Privacy Pools circuit files', !has('vendor/pool-circuits'), 'pnpm', 'pool:circuits');
run(n.officialPool ? 'Privacy Pools: official deployment' : 'Privacy Pools: test deployment', !load(`${n.name}.pool`), 'pnpm', 'deploy:pool', n.name);
run('Web app settings', true, 'pnpm', 'web:config', n.name, url ?? 'http://127.0.0.1:8787');
run('Web app build', true, 'pnpm', '--filter', '@outis/web', 'build');
console.log(`\nReady. Start it with:  pnpm start ${n.name}`);
process.exit(0);
