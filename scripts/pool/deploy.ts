// Deploys our own Privacy Pools copy to a TEST network. Usage: pnpm deploy:pool <network>
import { spawnSync } from 'node:child_process';
import { parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { connect, env, load, pickNetwork, save, type PoolDeployment } from '../lib/networks.ts';

const n = pickNetwork();
if (n.officialPool) { save(`${n.name}.pool`, n.officialPool); console.log('Using the official 0xbow deployment.'); process.exit(0); }
if (n.chainId !== 97) throw new Error('0xbow contracts may only be deployed for testing.');
if (n.name !== 'local' && load(`${n.name}.pool`)) throw new Error(`deployments/${n.name}.pool.json exists. Move it away to deploy again.`);
const { pub, wallet } = connect(n), postman = privateKeyToAccount(env('POSTMAN_KEY')), relayer = privateKeyToAccount(env('RELAYER_KEY'));
const price = await pub.getGasPrice(); // the pool needs about 40M gas to deploy; the rest pays for approvals and relaying
for (const [to, want] of [[postman.address, 70_000_000n * price + parseEther('0.005')], [relayer.address, 20_000_000n * price + parseEther('0.005')]] as const) {
  const missing = want - (await pub.getBalance({ address: to }));
  if (missing > 0n) await pub.waitForTransactionReceipt({ hash: await wallet.sendTransaction({ to, value: missing }) });
}
const gasPrice = (price * 11n / 10n).toString();
const r = spawnSync('forge', ['script', 'script/DeployE2ELocal.s.sol', '--sig', 'runLocal()', '--rpc-url', n.rpcUrl, '--broadcast', '--slow',
  '--with-gas-price', gasPrice, '--priority-gas-price', gasPrice,
  '--libraries', 'poseidon-solidity/PoseidonT3.sol:PoseidonT3:0x3333333C0A88F9BE4fd23ed0536F9B6c427e3B93',
  '--libraries', 'poseidon-solidity/PoseidonT4.sol:PoseidonT4:0x4443338EF595F44e0121df4C21102677B142ECF0'], {
  cwd: new URL('../../vendor/privacy-pools/packages/contracts/', import.meta.url), encoding: 'utf8', maxBuffer: 1 << 28,
  env: { ...process.env, PRIVATE_KEY: env('POSTMAN_KEY') },
});
const out = r.stdout + r.stderr;
if (r.status !== 0) { console.error(out.replaceAll(env('POSTMAN_KEY'), '<key>').slice(-3000)); process.exit(1); }
const at = (k: string) => { const m = out.match(new RegExp(`${k}[=: ]+(0x[0-9a-fA-F]{40})`)); if (!m) throw new Error(`No ${k} in the forge output.`); return m[1] as `0x${string}`; };
const block = out.match(/DEPLOYBLOCK[=: ]+(\d+)/)?.[1];
if (!block) throw new Error('No DEPLOYBLOCK in the forge output.');
const d: PoolDeployment = {
  poolAddress: at('POOLVAULT'), entrypointAddress: at('ENTRYPOINT'), keystoreAddress: at('KEYSTORE'), aspRegistryAddress: at('ASPREGISTRY'), relayAddress: at('PRIVACYPOOLRELAY'), relayerAddress: relayer.address,
  fromBlock: block, aspUrl: 'http://127.0.0.1:3001', relayerUrl: 'http://127.0.0.1:3000', minDepositBNB: '0.001', official: false,
};
for (const a of [d.poolAddress, d.entrypointAddress, d.keystoreAddress, d.relayAddress]) if (!(await pub.getCode({ address: a }))) throw new Error(`Nothing was deployed at ${a}.`);
save(`${n.name}.pool`, d);
console.log(d);
process.exit(0);
