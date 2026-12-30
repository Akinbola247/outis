// BabyJubjub and Poseidon, matching circomlib. Balances are micro-dollars (1e-6 USD).
import { babyjubjub } from '@noble/curves/misc';
import { hmac } from '@noble/hashes/hmac';
import { sha256, sha512 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import { poseidon1, poseidon3, poseidon5 } from 'poseidon-lite';
import generators from '../../../circuits/generators.json' with { type: 'json' };

type Pt = InstanceType<typeof babyjubjub.Point>;
export interface Point { x: bigint; y: bigint }
export interface Signature { R8x: bigint; R8y: bigint; S: bigint }

const Curve = babyjubjub.Point;
// Prime subgroup order. noble's Fn.ORDER is the full curve order, eight times larger.
const ORDER = 2736030358979909402780800718157159386076813972158567259200215660948447373041n;
const at = ([x, y]: string[]): Pt => Curve.fromAffine({ x: BigInt(x!), y: BigInt(y!) });
const G = at(generators.G), L = at(generators.L), K = at(generators.K), H = at(generators.H);
const BASE8 = at([
  '5299619240641551281634865583518297030282874472190772894086521144482721001553',
  '16950150798460657717958625567821834550301663161624707787222815936182638968203',
]);
const mul = (p: Pt, s: bigint): Pt => (s === 0n ? Curve.ZERO : p.multiply(s));
const toPoint = (p: Pt): Point => p.toAffine();
const fromPoint = (p: Point): Pt => { const q = Curve.fromAffine(p); q.assertValidity(); return q; };

export const MAX_U64 = (1n << 64n) - 1n;
export const isU64 = (v: bigint) => v >= 0n && v <= MAX_U64;
export const hash1 = (v: bigint): bigint => poseidon1([v]);

export function commit(n: { bal: bigint; did: bigint; nk: bigint; r: bigint }): Point {
  if (!isU64(n.bal) || !isU64(n.did)) throw new Error('Balance or deposit id is out of range.');
  return toPoint(mul(G, n.bal).add(mul(L, n.did)).add(mul(K, n.nk)).add(mul(H, n.r)));
}
/** C + m*G: how the operator returns the unused part of a call without knowing the balance. */
export const addBalance = (c: Point, m: bigint): Point => toPoint(fromPoint(c).add(mul(G, m)));

// ── Note signatures (EdDSA with Poseidon, as checked by circomlib's EdDSAPoseidonVerifier) ──
const wide = (b: Uint8Array) => BigInt('0x' + bytesToHex(b)) % ORDER;
export class NoteSigner {
  readonly #x: bigint; readonly #prefix: Uint8Array; readonly publicKey: Point;
  constructor(secretHex: string) {
    const secret = hexToBytes(secretHex.replace(/^0x/, ''));
    if (secret.length !== 32) throw new Error('The note-signing key must be 32 bytes.');
    this.#x = wide(hmac(sha512, secret, utf8ToBytes('outis/signer/scalar')));
    this.#prefix = hmac(sha512, secret, utf8ToBytes('outis/signer/nonce'));
    this.publicKey = toPoint(BASE8.multiply(this.#x));
  }
  sign(domain: bigint, c: Point): Signature {
    const m = poseidon3([domain, c.x, c.y]);
    const r = wide(hmac(sha512, this.#prefix, utf8ToBytes(m.toString())));
    const R = toPoint(BASE8.multiply(r));
    const h = poseidon5([R.x, R.y, this.publicKey.x, this.publicKey.y, m]);
    return { R8x: R.x, R8y: R.y, S: (r + ((8n * h) % ORDER) * this.#x) % ORDER };
  }
}
export function verifySignature(domain: bigint, A: Point, c: Point, s: Signature): boolean {
  try {
    if (s.S < 0n || s.S >= ORDER) return false;
    const m = poseidon3([domain, c.x, c.y]);
    const h = poseidon5([s.R8x, s.R8y, A.x, A.y, m]);
    return mul(BASE8, s.S).equals(fromPoint({ x: s.R8x, y: s.R8y }).add(mul(fromPoint(A), (8n * h) % ORDER)));
  } catch { return false; }
}

// ── Secrets ──
const MASK250 = (1n << 250n) - 1n;
export const newSeed = (): string => bytesToHex(randomBytes(32));
/** Every note secret is derived from a seed, so a wallet can be rebuilt from its seed alone. */
export const derive = (seed: string, ...path: (string | number | bigint)[]): bigint =>
  (BigInt('0x' + bytesToHex(hmac(sha256, hexToBytes(seed), utf8ToBytes(path.join('/'))))) & MASK250) || 1n;
export const deriveSeed = (seed: string, ...path: (string | number | bigint)[]): string =>
  bytesToHex(hmac(sha256, hexToBytes(seed), utf8ToBytes(['seed', ...path].join('/'))));
export const sha256Hex = (data: string | Uint8Array): string =>
  bytesToHex(sha256(typeof data === 'string' ? utf8ToBytes(data) : data));
