// Pays for a Purse with real shielded ZEC and asks a question with it. Records both chains' transactions.
// Usage: pnpm e2e:zec <bsc-testnet|bsc-mainnet>      The first run prints an address; send it some ZEC and run it again.
import { writeFileSync } from 'node:fs';
import { createProver, deriveSeed, newSeed, OutisClient, ownerHash, PrivateAI, proveIssue, vaultAbi, wirePoint, type Note } from '@outis/core';
import { nodeArtifacts } from '@outis/core/node';
import { privateKeyToAccount } from 'viem/accounts';
import { ZingoWallet } from '../../apps/gateway/src/zcash.ts';
import { connect, load, pickNetwork, type Deployment } from '../lib/networks.ts';

const n = pickNetwork(), d = load<Deployment>(n.name)!, main = n.chainId === 56, root = new URL('../../', import.meta.url), gateway = process.env.GATEWAY_URL ?? 'http://127.0.0.1:8787', U = 1_000_000n;
const payer = new ZingoWallet(process.env.ZINGO_CLI ?? new URL('vendor/zcash/bin/zingolib-cli', root).pathname, new URL(`data/zcash-payer-${main ? 'main' : 'test'}`, root).pathname, main ? 'main' : 'test', main ? 'https://zec.rocks:443' : 'https://testnet.zec.rocks:443');
const zec = (z: bigint | string) => (Number(z) / 1e8).toFixed(8), steps: { step: string; tx?: string; detail?: string; seconds: number }[] = [], t0 = Date.now();
const done = (step: string, tx?: string, detail?: string) => { steps.push({ step, tx, detail, seconds: Math.round((Date.now() - t0) / 1000) }); console.log(`${String(steps.at(-1)!.seconds).padStart(5)}s  ${step}${detail ? `: ${detail}` : ''}${tx ? `  ${tx}` : ''}`); };

const seed = newSeed(), salt = 1n, oh = ownerHash(seed, salt), amount = 10n * U, prover = createProver(nodeArtifacts), client = new OutisClient(gateway, globalThis.fetch, prover), info = await client.info();
if (!info.zcash) throw new Error('This gateway does not take ZEC. Set ZCASH_VIEWING_KEY and restart it.');
const { pub } = connect(n), did = await pub.readContract({ address: d.vault, abi: vaultAbi, functionName: 'depositId', args: [info.operator, oh, salt] });
const first: Note = { seed, did, index: 0, bal: amount }, issue = await proveIssue(prover, first);
const order = await client.orderZec({ amount: String(amount), ownerHash: String(oh), salt: String(salt), note: wirePoint(issue.note), proof: issue.proof, gasTo: privateKeyToAccount(`0x${deriveSeed(seed, 'gas')}`).address });
done('Ordered a $10 deposit', undefined, `${zec(order.zat)} ZEC`);

const { spendable_balance: have } = await payer.command(['spendable_balance'], true);
if (BigInt(have) < BigInt(order.zat) + 50_000n) {
  console.log(`\nThe paying wallet can spend ${zec(String(have))} ZEC. Send it at least ${zec(BigInt(order.zat) * 11n / 10n + 50_000n)} ZEC, wait a few minutes, and run this again:\n${await payer.address()}`);
  process.exit(1);
}
const sent = await payer.command(['quicksend', JSON.stringify([{ address: order.address, amount: Number(order.zat), memo: order.memo }])], true);
if (!sent.txids?.length) throw new Error(`The ZEC was not sent: ${JSON.stringify(sent)}`);
done('Paid in shielded ZEC', sent.txids[0]);
for (let was = '', end = Date.now() + 45 * 60_000; ;) {
  const o = await client.zecOrder(order.id), now = o.state === 'waiting' ? (o.received === '0' ? 'waiting for the payment' : 'payment seen, waiting for confirmations') : o.state;
  if (now !== was) console.log(`        ${was = now}`);
  if (o.state === 'deposited') { done('The gateway made the deposit on BNB Chain', o.tx ?? undefined); break; }
  if (Date.now() > end) throw new Error('No deposit after 45 minutes.');
  await new Promise((r) => setTimeout(r, 10_000));
}
const purse = { n: await client.claim(first), get: () => purse.n, set: (x: Note) => { purse.n = x; } }, ai = new PrivateAI(client);
done('Purse signed', undefined, '$10.00');
globalThis.fetch = ai.wrap(globalThis.fetch);
const { text, receipt } = await ai.ask(purse, info.models[0]!.id, [{ role: 'user', content: 'In one sentence: why pay for AI in shielded ZEC?' }], 1024);
done('Asked as nobody', undefined, `"${text.trim().slice(0, 90)}" cost $${Number(receipt.cost) / 1e6}, signed by ${receipt.signedBy}`);
writeFileSync(new URL(`deployments/${n.name}.zec.json`, root), JSON.stringify({ at: new Date().toISOString(), network: n.name, zcash: info.zcash, vault: d.vault, provider: info.provider, steps }, null, 2) + '\n');
console.log(`\nAll ${steps.length} steps passed. Saved to deployments/${n.name}.zec.json`);
process.exit(0);
