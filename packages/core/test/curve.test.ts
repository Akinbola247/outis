// Cross-checks our small curve code against circomlibjs, the reference for these circuits.
import { buildBabyjub, buildEddsa, buildPoseidon } from 'circomlibjs';
import { beforeAll, expect, test } from 'vitest';
import generators from '../../../circuits/generators.json' with { type: 'json' };
import { addBalance, commit, derive, hash1, newSeed, NoteSigner, verifySignature } from '../src/index.ts';
import { poseidon3 } from 'poseidon-lite';

let b: any, ed: any, po: any;
beforeAll(async () => { [b, ed, po] = await Promise.all([buildBabyjub(), buildEddsa(), buildPoseidon()]); }, 60_000);
const n = { bal: 123456789n, did: (1n << 64n) - 5n, nk: derive(newSeed(), 'a'), r: derive(newSeed(), 'b') };

test('commitment matches circomlibjs', () => {
  const F = b.F, m = (g: string[], s: bigint) => b.mulPointEscalar(g.map((x) => F.e(x)), s);
  const p = [m(generators.G, n.bal), m(generators.L, n.did), m(generators.K, n.nk), m(generators.H, n.r)].reduce((x, y) => b.addPoint(x, y));
  expect(commit(n)).toEqual({ x: F.toObject(p[0]), y: F.toObject(p[1]) });
});
test('refund adds to the hidden balance', () => {
  expect(addBalance(commit(n), 77n)).toEqual(commit({ ...n, bal: n.bal + 77n }));
  expect(addBalance(commit(n), 0n)).toEqual(commit(n));
});
