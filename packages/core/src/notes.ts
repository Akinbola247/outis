// Note operations a wallet performs. Pure functions over plain data, so state is easy to store and test.
import { addBalance, commit, derive, deriveSeed, hash1, isU64, verifySignature, type Point, type Signature } from './curve.ts';
import type { Prover, WireProof } from './prove.ts';

/** What the operator publishes about one vault. */
export interface VaultKey { domain: bigint; signer: Point }
/** Spending power. `index` walks a chain of notes, all derived from `seed`. */
export interface Note { seed: string; did: bigint; index: number; bal: bigint; sig?: Signature }

const secrets = (seed: string, did: bigint, index: number) => ({ nk: derive(seed, 'nk', did, index), r: derive(seed, 'r', did, index) });
const open = (n: Note) => ({ bal: n.bal, did: n.did, ...secrets(n.seed, n.did, n.index) });
export const commitment = (n: Note): Point => commit(open(n));
export const nullifier = (n: Pick<Note, 'seed' | 'did' | 'index'>): bigint => hash1(secrets(n.seed, n.did, n.index).nk);
export const ownerSecret = (seed: string, salt: bigint) => derive(seed, 'owner', salt);
export const ownerHash = (seed: string, salt: bigint) => hash1(ownerSecret(seed, salt));

export function accept(key: VaultKey, n: Note, sig: Signature): Note {
  if (!verifySignature(key.domain, key.signer, commitment(n), sig)) throw new Error('The gateway returned a note with a bad signature.');
  return { ...n, sig };
}
const signed = (n: Note): Signature => {
  if (!n.sig) throw new Error('This note is not signed yet.');
  return n.sig;
};
const base = (key: VaultKey, n: Note) => ({ domain: key.domain, Ax: key.signer.x, Ay: key.signer.y, nullifier: nullifier(n), ...open(n) });

export async function proveIssue(prover: Prover, n: Note) {
  const c = commitment(n);
  const { proof } = await prover.prove('issue', { ...open(n), Nx: c.x, Ny: c.y });
  return { proof, note: c };
}

export interface SpendRequest { nullifier: bigint; cmax: bigint; note: Point; proof: WireProof }
export async function proveSpend(prover: Prover, key: VaultKey, n: Note, cmax: bigint): Promise<{ request: SpendRequest; settle: (refund: bigint) => Note }> {
  if (!isU64(cmax) || cmax > n.bal) throw new Error('This balance is too low for the call.');
  const next: Note = { seed: n.seed, did: n.did, index: n.index + 1, bal: n.bal - cmax };
  const c = commitment(next), s = open(next);
  const { proof } = await prover.prove('spend', { ...base(key, n), ...signed(n), cmax, Nx: c.x, Ny: c.y, nk2: s.nk, r2: s.r });
  return { request: { nullifier: nullifier(n), cmax, note: c, proof }, settle: (refund) => settle(next, cmax, refund) };
}
function settle(next: Note, cmax: bigint, refund: bigint): Note {
  if (refund < 0n || refund > cmax) throw new Error('The refund is larger than the amount held.');
  return { ...next, bal: next.bal + refund };
}

export interface SplitRequest { nullifier: bigint; notes: [Point, Point]; proof: WireProof }
/** Moves `amount` into a new Allowance with its own seed. The remainder stays with the parent. */
export async function proveSplit(prover: Prover, key: VaultKey, n: Note, amount: bigint, childSeed = allowanceSeed(n)) {
  if (amount <= 0n || amount > n.bal) throw new Error('The Purse does not hold that much.');
  const child: Note = { seed: childSeed, did: n.did, index: 0, bal: amount };
  const rest: Note = { seed: n.seed, did: n.did, index: n.index + 1, bal: n.bal - amount };
  const a = commitment(child), b = commitment(rest), x = open(child), y = open(rest);
  const { proof } = await prover.prove('split', {
    ...base(key, n), ...signed(n), X1: a.x, Y1: a.y, X2: b.x, Y2: b.y, bal1: amount, nk1: x.nk, r1: x.r, nk2: y.nk, r2: y.r,
  });
  const request: SplitRequest = { nullifier: nullifier(n), notes: [a, b], proof };
  return { request, child, rest };
}
export const allowanceSeed = (n: Pick<Note, 'seed' | 'did' | 'index'>) => deriveSeed(n.seed, 'allowance', n.did, n.index);

/** Works with or without the operator's signature. Without one the note must be recorded onchain. */
export async function proveExit(prover: Prover, key: VaultKey, n: Note, owner: bigint, to: `0x${string}`) {
  const c = commitment(n), isSigned = n.sig !== undefined;
  const sig = n.sig ?? { R8x: 0n, R8y: 1n, S: 0n };
  const { proof } = await prover.prove('exit', {
    ...base(key, n), ...sig, owner, ownerHash: hash1(owner), to: BigInt(to), signed: isSigned ? 1n : 0n,
    Cx: isSigned ? 0n : c.x, Cy: isSigned ? 0n : c.y,
  });
  return { did: n.did, balance: n.bal, nullifier: nullifier(n), to, note: c, isSigned, proof };
}
export { addBalance };
