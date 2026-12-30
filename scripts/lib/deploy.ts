// Deploys Outis. The same code runs on a local chain, BSC testnet and BNB Chain mainnet.
import { readFileSync } from 'node:fs';
import type { Account, Address, Chain, Hex, PublicClient, Transport, WalletClient } from 'viem';
import type { Point } from '@outis/core';

export type Wallet = WalletClient<Transport, Chain, Account>;
const artifact = (name: string) => {
  const j = JSON.parse(readFileSync(new URL(`../../contracts/out/${name}.sol/${name}.json`, import.meta.url), 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode.object as Hex };
};
export async function deployContract(pub: PublicClient, wallet: Wallet, name: string, args: unknown[] = []): Promise<Address> {
  const hash = await wallet.deployContract({ ...artifact(name), args });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== 'success' || !r.contractAddress) throw new Error(`Deploying ${name} failed: ${hash}`);
  return r.contractAddress;
}
export interface VaultSettings {
  token: Address; scale: bigint; minDeposit: bigint; maxDeposit: bigint; maxTotal: bigint;
  window: number; life: number; operator: Address; signer: Point;
}
export async function deployVault(pub: PublicClient, wallet: Wallet, s: VaultSettings) {
  const v: Record<string, Address> = {};
  for (const n of ['Issue', 'Spend', 'Split', 'Exit']) v[n] = await deployContract(pub, wallet, `${n}Verifier`);
  const vault = await deployContract(pub, wallet, 'OutisVault', [{
    ...s, signerX: s.signer.x, signerY: s.signer.y, issue: v.Issue, spend: v.Spend, split: v.Split, exit: v.Exit,
  }]);
  return { vault, verifiers: v };
}
