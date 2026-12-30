// The whole money path with real proofs against the real contracts on a local chain.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Address } from 'viem';
import { accept, addBalance, checkProof, commitment, createProver, newSeed, NoteSigner, nullifier, ownerHash, ownerSecret,
  proveExit, proveIssue, proveSpend, proveSplit, testUsdAbi, toSolidity, vaultAbi, type Note, type VaultKey } from '../src/index.ts';
import { nodeArtifacts } from '../src/node.ts';
import { deployContract, deployVault } from '../../../scripts/lib/deploy.ts';
import { startAnvil } from './anvil.ts';

const U = 1_000_000n, HOUR = 3600, DAY = 86400;
const prover = createProver(nodeArtifacts), signer = new NoteSigner(newSeed());
let chain: Awaited<ReturnType<typeof startAnvil>>, vault: Address, usd: Address, key: VaultKey;
const op = () => chain.wallet(0), user = () => chain.wallet(1);
const stranger = '0x00000000000000000000000000000000000000ee' as Address;
let payee = 0x1000n;
const newPayee = () => `0x${(payee++).toString(16).padStart(40, '0')}` as Address;

const send = async (w: ReturnType<typeof op>, functionName: string, args: unknown[]) => {
  const { request } = await chain.pub.simulateContract({ address: vault, abi: vaultAbi, functionName, args, account: w.account } as any);
  const r = await chain.pub.waitForTransactionReceipt({ hash: await w.writeContract(request as any) });
  gas[functionName] = Number(r.gasUsed);
  return r;
};
const gas: Record<string, number> = {};
const cash = async (a: Address) => (await chain.pub.readContract({ address: usd, abi: testUsdAbi, functionName: 'balanceOf', args: [a] })) / 10n ** 12n;

beforeAll(async () => {
  chain = await startAnvil(18545);
  usd = await deployContract(chain.pub, op(), 'TestUSD');
  ({ vault } = await deployVault(chain.pub, op(), {
    token: usd, scale: 10n ** 12n, minDeposit: U, maxDeposit: 1000n * U, maxTotal: 100_000n * U, window: HOUR, life: 30 * DAY,
    operator: op().account.address, signer: signer.publicKey,
  }));
  key = { domain: await chain.pub.readContract({ address: vault, abi: vaultAbi, functionName: 'domain' }), signer: signer.publicKey };
  for (const [fn, args] of [['mint', [user().account.address, 10n ** 22n]], ['approve', [vault, 10n ** 30n]]] as const) {
    await chain.pub.waitForTransactionReceipt({ hash: await user().writeContract({ address: usd, abi: testUsdAbi, functionName: fn, args } as any) });
  }
}, 60_000);
afterAll(() => { console.log('gas', gas); chain?.stop(); });

async function fund(amount: bigint) {
  const seed = newSeed(), salt = 1n, oh = ownerHash(seed, salt);
  const did = await chain.pub.readContract({ address: vault, abi: vaultAbi, functionName: 'depositId', args: [user().account.address, oh, salt] });
  const note: Note = { seed, did, index: 0, bal: amount };
  const { proof, note: c } = await proveIssue(prover, note);
  await send(user(), 'deposit', [amount, oh, salt, c.x, c.y, toSolidity(proof)]);
  return { unsigned: note, note: accept(key, note, signer.sign(key.domain, c)), owner: ownerSecret(seed, salt), did };
}
/** One call: the operator checks the proof, returns what was not used, and signs. */
async function call(n: Note, cmax: bigint, cost: bigint) {
  const { request: q, settle } = await proveSpend(prover, key, n, cmax);
  expect(await checkProof(nodeArtifacts, 'spend', [key.domain, key.signer.x, key.signer.y, q.cmax, q.nullifier, q.note.x, q.note.y], q.proof)).toBe(true);
  const refund = cmax - cost, unsigned = settle(refund);
  return { q, refund, unsigned, next: accept(key, unsigned, signer.sign(key.domain, addBalance(q.note, refund))) };
}
const startExit = async (n: Note, owner: bigint, to: Address, as = user()) => {
  const e = await proveExit(prover, key, n, owner, to);
  await (e.isSigned
    ? send(as, 'startExit', [e.did, e.balance, e.nullifier, to, toSolidity(e.proof)])
    : send(as, 'startExitKnown', [e.did, e.balance, e.nullifier, to, e.note.x, e.note.y, toSolidity(e.proof)]));
  return e;
};
const challenge = (c: Awaited<ReturnType<typeof call>>, refund = c.refund) =>
  send(op(), 'challengeSpend', [c.q.nullifier, c.q.cmax, refund, c.q.note.x, c.q.note.y, toSolidity(c.q.proof)]);

test('spend, then walk away with the exact remainder; operator collects the exact usage', async () => {
  const f = await fund(10n * U), to = newPayee();
  let n = f.note;
  for (const cost of [1234n, 40_000n, 777n]) n = (await call(n, 50_000n, cost)).next;
  const e = await startExit(n, f.owner, to);
  await expect(send(user(), 'finishExit', [e.nullifier])).rejects.toThrow('TooEarly');
  await chain.warp(HOUR);
  await send(user(), 'finishExit', [e.nullifier]);
  expect(await cash(to)).toBe(10n * U - 42_011n);
  await expect(send(op(), 'sweep', [f.did])).rejects.toThrow('TooEarly');
  await chain.warp(31 * DAY);
  const before = await cash(op().account.address);
  await send(op(), 'sweep', [f.did]);
  expect(await cash(op().account.address) - before).toBe(42_011n);
}, 60_000);

test('exiting with an old balance is cancelled', async () => {
  const f = await fund(10n * U), c = await call(f.note, 50_000n, 30_000n);
  const e = await startExit(f.note, f.owner, newPayee());
  await challenge(c);
  await chain.warp(HOUR);
  await expect(send(user(), 'finishExit', [e.nullifier])).rejects.toThrow('NoSuchExit');
  await expect(startExit(f.note, f.owner, newPayee())).rejects.toThrow('NoteUsed');
}, 60_000);

test('a refund the operator kept back is recovered onchain', async () => {
  const f = await fund(10n * U), c = await call(f.note, 50_000n, 20_000n), to = newPayee();
  await startExit(f.note, f.owner, newPayee());
  await challenge(c);
  const e = await startExit(c.unsigned, f.owner, to);
  await chain.warp(HOUR);
  await send(user(), 'finishExit', [e.nullifier]);
  expect(await cash(to)).toBe(10n * U - 20_000n);
}, 60_000);

test('full refund when the operator never answers a deposit', async () => {
  const f = await fund(5n * U), to = newPayee();
  const e = await startExit(f.unsigned, f.owner, to);
  await chain.warp(HOUR);
  await send(user(), 'finishExit', [e.nullifier]);
  expect(await cash(to)).toBe(5n * U);
}, 60_000);

test('an Allowance can spend but not cash out, and the Purse can take it back unspent', async () => {
  const f = await fund(100n * U), s = await proveSplit(prover, key, f.note, 20n * U);
  const child = accept(key, s.child, signer.sign(key.domain, s.request.notes[0]));
  const rest = accept(key, s.rest, signer.sign(key.domain, s.request.notes[1]));
  const c = await call(child, 50_000n, 9_000n);
  expect(c.next.bal).toBe(20n * U - 9_000n);
  await expect(startExit(c.next, ownerSecret(child.seed, 1n), newPayee())).rejects.toThrow('BadProof');

  const stale = await startExit(f.note, f.owner, newPayee());
  await send(op(), 'challengeSplit', [stale.nullifier, s.request.notes.flatMap((p) => [p.x, p.y]), toSolidity(s.request.proof)]);
  const a = newPayee(), b = newPayee();
  const e1 = await startExit(rest, f.owner, a), e2 = await startExit(c.next, f.owner, b);
  await chain.warp(HOUR);
  await send(user(), 'finishExit', [e1.nullifier]);
  await send(user(), 'finishExit', [e2.nullifier]);
  expect([await cash(a), await cash(b)]).toEqual([80n * U, 20n * U - 9_000n]);
}, 60_000);

test('tampering fails', async () => {
  const f = await fund(10n * U), e = await proveExit(prover, key, f.note, f.owner, newPayee());
  await expect(send(user(), 'startExit', [e.did, e.balance, e.nullifier, stranger, toSolidity(e.proof)])).rejects.toThrow('BadProof');
  await expect(send(user(), 'startExit', [e.did, e.balance + 1n, e.nullifier, e.to, toSolidity(e.proof)])).rejects.toThrow('BadProof');
  await expect(proveSpend(prover, key, f.note, 11n * U)).rejects.toThrow('too low');
  const forged = { ...f.note, bal: 20n * U };
  await expect(proveSpend(prover, key, forged, U)).rejects.toThrow();
  const { request: q } = await proveSpend(prover, key, f.note, U);
  const signals = [key.domain, key.signer.x, key.signer.y, 1n, q.nullifier, q.note.x, q.note.y];
  expect(await checkProof(nodeArtifacts, 'spend', signals, q.proof)).toBe(false);
  expect(q.nullifier).toBe(nullifier(f.note));
  expect(commitment(f.unsigned)).toEqual(commitment(f.note));
}, 60_000);
