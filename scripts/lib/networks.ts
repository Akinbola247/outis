// Everything that differs between networks. Moving to mainnet means choosing another entry here.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const root = new URL('../../', import.meta.url);
try { process.loadEnvFile(new URL('.env', root)); } catch { /* set some other way */ }
const U = 1_000_000n;

export interface PoolDeployment {
  poolAddress: Address; entrypointAddress: Address; keystoreAddress: Address; aspRegistryAddress: Address; relayAddress: Address; relayerAddress: Address;
  fromBlock: string; aspUrl: string; relayerUrl: string; minDepositBNB: string; official: boolean;
}
export interface Network {
  name: string; chainId: 97 | 56; rpcUrl: string; publicRpcUrl?: string; explorer: string; swapRouter: Address;
  /** A server that keeps events from long ago, which most public ones delete. Slower, so only for what the others refuse. */ historyRpcUrl?: string;
  /** null: deploy the free test dollar. */
  token: Address | null;
  limits: { minDeposit: bigint; maxDeposit: bigint; maxTotal: bigint; window: number; life: number };
  /** Set when 0xbow runs the pool. Otherwise scripts/pool/deploy.ts makes our own test copy. */
  officialPool: PoolDeployment | null;
}
const testnet: Network = {
  name: 'bsc-testnet', chainId: 97, rpcUrl: 'https://bsc-testnet-rpc.publicnode.com', historyRpcUrl: 'https://97.rpc.thirdweb.com', explorer: 'https://testnet.bscscan.com',
  swapRouter: '0xD99D1c33F9fC3444f8101754aBC46c52416550D1', token: null,
  limits: { minDeposit: U, maxDeposit: 1_000n * U, maxTotal: 100_000n * U, window: 600, life: 30 * 86_400 }, // short window so the demo can show an exit
  officialPool: null,
};
export const networks: Record<string, Network> = {
  'bsc-testnet': testnet,
  local: { ...testnet, name: 'local', rpcUrl: 'http://127.0.0.1:18645', historyRpcUrl: undefined }, // an anvil fork of BSC testnet
  'bsc-mainnet': {
    name: 'bsc-mainnet', chainId: 56, rpcUrl: 'https://bsc-rpc.publicnode.com', explorer: 'https://bscscan.com',
    swapRouter: '0x10ED43C718714eb63d5aA57B78B54704E256024E', token: '0x55d398326f99059fF775485246999027B3197955',
    limits: { minDeposit: 5n * U, maxDeposit: 100n * U, maxTotal: 2_000n * U, window: 86_400, life: 90 * 86_400 }, // small until audited
    officialPool: {
      poolAddress: '0x0Eb42804BF897662aF851370eaeAdcDBEC1b97ed', entrypointAddress: '0xca1e072236D231130059eeA6Bfceb7F4e9a1F0C3',
      keystoreAddress: '0x6E463391c79b7e1A88eF26E0B023f9A6C9938a71', aspRegistryAddress: '0x259C0BEa1d783c202509BD3b2688d23b8AEf58B0',
      relayAddress: '0x01a8Fa4dbb60187aD8d3c3d08E7Fb8C14198A461', relayerAddress: '0x9e2f1B234953F46c6091636290E9035618EA3C07', fromBlock: '119401440', aspUrl: 'https://api-v2.0xbow.io', relayerUrl: 'https://relayer-v2-prod-149184580131.us-east1.run.app',
      minDepositBNB: '0.02', official: true,
    },
  },
};
export function pickNetwork(arg = process.argv[2]): Network {
  const n = networks[arg ?? ''];
  if (!n) throw new Error(`Choose a network: ${Object.keys(networks).join(', ')}`);
  // RPC_URL may contain an API key, so it is used here but never written to a file or shown to a browser.
  return { ...n, publicRpcUrl: n.rpcUrl, rpcUrl: (n.name === 'local' ? undefined : process.env.RPC_URL) ?? n.rpcUrl };
}
export const env = (k: string): Hex => { const v = process.env[k]; if (!v) throw new Error(`Set ${k}. Run: pnpm keys`); return v as Hex; };
export function connect(n: Network, key?: Hex) {
  const chain = defineChain({ id: n.chainId, name: n.name, nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 }, rpcUrls: { default: { http: [n.rpcUrl] } } });
  const transport = http(n.rpcUrl, { timeout: 30_000, retryCount: 4 });
  const pub = createPublicClient({ chain, transport, pollingInterval: n.name === 'local' ? 200 : 1000 });
  // A public RPC is many servers, and the next request may reach one that is a few blocks behind. Waiting a few blocks
  // (about 3 seconds) lets them all catch up, so a step never fails because it cannot see the one before it.
  if (n.name !== 'local') { const wait = pub.waitForTransactionReceipt; pub.waitForTransactionReceipt = (a) => wait({ confirmations: 6, ...a }); }
  const wallet = createWalletClient({ chain, transport, account: privateKeyToAccount(key ?? env('OPERATOR_KEY')) });
  return { pub, wallet };
}
const file = (name: string) => new URL(`deployments/${name}.json`, root);
export const load = <T>(name: string): T | null => (existsSync(file(name)) ? JSON.parse(readFileSync(file(name), 'utf8')) : null);
export const save = (name: string, v: object) => writeFileSync(file(name), JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2) + '\n');
export interface Deployment {
  network: string; chainId: number; rpcUrl: string; explorer: string; vault: Address; funder: Address; token: Address; testToken: boolean;
  verifiers: Record<string, Address>; fromBlock: string; window: number; life: number; signer: { x: string; y: string };
}
