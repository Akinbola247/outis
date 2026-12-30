// Runs the whole product against live services and records every transaction.
// Usage: pnpm e2e <network> [pool] [nym]   "pool" routes the money through Privacy Pools first; "nym" reaches the gateway through the mixnet.
// Set GATEWAY_URL to test a server that is not on this machine.
import { writeFileSync } from 'node:fs';
import { formatEther, parseEther, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createProver, funderAbi, newSeed, OutisClient, ownerHash, ownerSecret, PrivateAI, proveExit, proveIssue, testUsdAbi, toSolidity, vaultAbi, type Note } from '@outis/core';
import { nodeArtifacts } from '@outis/core/node';
import { PoolWallet } from '@outis/pool';
import { connect, load, pickNetwork, type Deployment, type PoolDeployment } from './lib/networks.ts';

const n = pickNetwork(), d = load<Deployment>(n.name)!, viaPool = process.argv.includes('pool'), viaNym = process.argv.includes('nym');
const gateway = process.env.GATEWAY_URL ?? 'http://127.0.0.1:8787', U = 1_000_000n, t0 = Date.now();
const steps: { step: string; tx?: string; detail?: string; seconds: number }[] = [];
const done = (step: string, tx?: string, detail?: string) => {
  steps.push({ step, tx, detail, seconds: Math.round((Date.now() - t0) / 100) / 10 });
  console.log(`${String(steps.at(-1)!.seconds).padStart(6)}s  ${step}${detail ? `: ${detail}` : ''}${tx ? `  ${tx}` : ''}`);
};
const { pub, wallet: company } = connect(n);
const wait = async (hash: Hex) => { const r = await pub.waitForTransactionReceipt({ hash }); if (r.status !== 'success') throw new Error(`Reverted: ${hash}`); return hash; };
const until = async <T>(what: string, f: () => Promise<T | undefined>, ms = 180_000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 2000))) { const v = await f(); if (v !== undefined) return v; }
  throw new Error(`Timed out waiting for ${what}.`);
};

const seed = newSeed(), prover = createProver(nodeArtifacts), amount = 10n * U;
// The address that funds the Purse is always new. With "pool", nothing onchain links it to the company.
const freshKey = generatePrivateKey(), fresh = connect(n, freshKey).wallet, budget = parseEther(n.chainId === 56 ? '0.03' : '0.01');
if (viaPool) {
  const at = load<PoolDeployment>(`${n.name}.pool`)!; // our test pool's services are reached through the gateway, as the app does
  const pool = { ...at, ...(at.official ? {} : { aspUrl: `${gateway}/pool/asp`, relayerUrl: `${gateway}/pool/relayer` }), chainId: n.chainId, rpcUrl: n.rpcUrl }, circuits = { directory: new URL('../vendor/pool-circuits', import.meta.url).pathname };
  const depositor = connect(n, generatePrivateKey()).wallet;
  await wait(await company.sendTransaction({ to: depositor.account.address, value: budget + parseEther('0.002') }));
  const w = await PoolWallet.open(pool, seed, depositor.account.address, circuits, depositor);
  done('Deposited BNB into Privacy Pools', await w.deposit(budget));
  const out = await PoolWallet.open(pool, seed, depositor.account.address, circuits); // no signer: it cannot touch the depositor's address
  const note = await until('pool approval', async () => (await out.ready()).find((x) => x.value >= budget));
  done('Pool deposit approved', undefined, `${formatEther(note.value)} BNB`);
  const r = await out.withdraw(note, fresh.account.address);
  done('Withdrew privately to a fresh address', r.hash, `${formatEther(r.received)} BNB, fee ${formatEther(r.fee)}`);
} else {
  done('Sent BNB to a fresh address', await wait(await company.sendTransaction({ to: fresh.account.address, value: budget })));
}

const salt = 1n, oh = ownerHash(seed, salt);
const did = await pub.readContract({ address: d.funder, abi: funderAbi, functionName: 'depositId', args: [fresh.account.address, oh, salt] });
const first: Note = { seed, did, index: 0, bal: amount }, issue = await proveIssue(prover, first);
const have = await pub.getBalance({ address: fresh.account.address }), gasPrice = await pub.getGasPrice(), gas = 1_200_000n;
const { request } = await pub.simulateContract({ address: d.funder, abi: funderAbi, functionName: 'depositBNB', account: fresh.account, value: have - gas * gasPrice, gas, gasPrice,
  args: [amount, oh, salt, issue.note.x, issue.note.y, toSolidity(issue.proof), (await pub.getBlock()).timestamp + 1200n] });
done('Funded the Purse from BNB', await wait(await fresh.writeContract(request)), '$10.00');

// From here on, everything the wallet sends to the gateway can go through the mixnet.
let transport: typeof fetch = globalThis.fetch;
if (viaNym) {
  const { createMixFetch } = await import('@nymproject/mix-fetch');
  transport = (await createMixFetch()) as unknown as typeof fetch;
  done('Connected to the Nym mixnet');
}
const client = new OutisClient(gateway, transport, prover), ai = new PrivateAI(client);
const clearnet = globalThis.fetch;
globalThis.fetch = ai.wrap(transport);
const info = await client.info(), model = info.models[0]!;
if (info.vault.toLowerCase() !== d.vault.toLowerCase()) throw new Error('The gateway serves another vault.');
let purse = await until('the gateway to see the deposit', () => client.claim(first).catch(() => undefined), 60_000);
done('Purse signed by the gateway', undefined, `provider: ${info.provider}`);
const { child, rest } = await client.split(purse, 4n * U);
purse = rest;
done('Split off an Allowance', undefined, '$4.00');
const held = { n: child, get: () => held.n, set: (x: Note) => { held.n = x; } };
for (const content of ['In one sentence: why would a law firm want private AI?', 'Say the same thing in five words.']) {
  const { text, receipt } = await ai.ask(held, model.id, [{ role: 'user', content }], 1024);
  done('Asked as nobody', undefined, `"${text.trim().slice(0, 90)}" cost $${Number(receipt.cost) / 1e6}, signed by ${receipt.signedBy}`);
}
const seen = await client.sync(child);
done('Purse checked the Allowance', undefined, `${seen.calls} calls, $${Number(seen.spent) / 1e6} spent`);
globalThis.fetch = clearnet;

const payee = privateKeyToAccount(generatePrivateKey()).address, owner = ownerSecret(seed, salt);
const cheat = await proveExit(prover, await client.key(), child, owner, payee); // the balance before those two calls
const exit = async (e: typeof cheat) => wait(await fresh.writeContract((await pub.simulateContract({ address: d.vault, abi: vaultAbi, functionName: 'startExit', account: fresh.account,
  args: [e.did, e.balance, e.nullifier, e.to, toSolidity(e.proof)], gas: 700_000n, gasPrice })).request));
done('Tried to cash out an already spent balance', await exit(cheat));
await until('the gateway to cancel it', async () => ((await pub.readContract({ address: d.vault, abi: vaultAbi, functionName: 'exits', args: [cheat.nullifier] }))[2] === 0n ? true : undefined), 120_000);
const [log] = await pub.getContractEvents({ address: d.vault, abi: vaultAbi, eventName: 'ExitCancelled', args: { nullifier: cheat.nullifier }, fromBlock: (await pub.getBlockNumber()) - 500n });
done('The gateway cancelled it', log?.transactionHash);

const honest = await proveExit(prover, await client.key(), purse, owner, payee);
done('Started walking away with the rest', await exit(honest), `$${Number(honest.balance) / 1e6}`);
if (n.name === 'local') { await pub.request({ method: 'evm_increaseTime' as never, params: [d.window] as never }); await pub.request({ method: 'evm_mine' as never }); }
else { console.log(`        waiting ${d.window / 60} minutes for the exit window`); }
await until('the exit window', async () => ((await pub.getBlock()).timestamp >= (await pub.readContract({ address: d.vault, abi: vaultAbi, functionName: 'exits', args: [honest.nullifier] }))[2] ? true : undefined), (d.window + 120) * 1000);
const paid = await wait(await fresh.writeContract((await pub.simulateContract({ address: d.vault, abi: vaultAbi, functionName: 'finishExit', account: fresh.account, args: [honest.nullifier], gas: 200_000n, gasPrice })).request));
const got = await pub.readContract({ address: d.token, abi: testUsdAbi, functionName: 'balanceOf', args: [payee] });
if (got !== honest.balance * 10n ** 12n) throw new Error(`Expected ${honest.balance}, got ${got}.`);
done('Walked away with the exact remainder', paid, `$${Number(got / 10n ** 12n) / 1e6}`);

const path = new URL(`../deployments/${n.name}.run.json`, import.meta.url);
writeFileSync(path, JSON.stringify({ at: new Date().toISOString(), network: n.name, vault: d.vault, viaPool, viaNym, provider: info.provider, steps }, null, 2) + '\n');
console.log(`\nAll ${steps.length} steps passed. Saved to deployments/${n.name}.run.json`);
process.exit(0);
