// The messages between a wallet and the gateway. Big numbers travel as decimal strings.
import { addBalance, sha256Hex, verifySignature, type Point, type Signature } from './curve.ts';
import { parseProof, type WireProof } from './prove.ts';
import type { SpendRequest, SplitRequest, VaultKey } from './notes.ts';

export interface Price { input: number; output: number } // nano-dollars per token
export interface Model { id: string; name: string; price: Price; cap: string; contextLength: number }
/** The largest request a call may send, and the longest answer a wallet asks for, about 1,100 words. Limits like these keep the bill and the amount held small. */
export const MAX_BODY = 128 * 1024, MAX_OUTPUT = 1500;
export interface GatewayInfo {
  chainId: number; vault: `0x${string}`; funder: `0x${string}` | null; token: `0x${string}`; domain: string; signer: { x: string; y: string };
  operator: `0x${string}`; provider: 'near' | 'test'; testSigner: `0x${string}` | null; models: Model[]; zcash: 'main' | 'test' | null; credit: CreditInfo;
  /** Test network only: the gateway hands out enough test BNB for a small deposit. */ practice: boolean;
}
/** Ways to start without BNB. `free` is the amount of the free credit in micro-dollars, `open` means it needs no sign-in (test network only). */
export interface CreditInfo { free: string; open: boolean; google: string | null; card: 'live' | 'test' | null }
export interface WirePoint { x: string; y: string }
export interface WireSignature { R8x: string; R8y: string; S: string }
export interface WireSpend { nullifier: string; cmax: string; note: WirePoint; proof: WireProof }
export interface WireSplit { nullifier: string; notes: [WirePoint, WirePoint]; proof: WireProof }
export interface CallRequest { spend: WireSpend; headers: Record<string, string>; body: string }
export interface Settlement { cost: string; refund: string; signature: WireSignature }
export interface CallResponse { settlement: Settlement; upstream: { status: number; contentType: string; body: string } }
export type Recovered =
  | { state: 'unknown' | 'pending' }
  | { state: 'spent'; cmax: string; settlement: Settlement }
  | { state: 'split'; signatures: [WireSignature, WireSignature] };

export interface ZecOrderRequest { amount: string; ownerHash: string; salt: string; note: WirePoint; proof: WireProof; gasTo: string }
/** `zat` is the price, `received` what has arrived so far, confirmed or not. */
export interface ZecOrder { id: string; address: string; memo: string; zat: string; received: string; expires: number; state: 'waiting' | 'paid' | 'deposited'; tx: string | null }

/** Credit has no deposit behind it, so all of it shares this id. The contract has no such deposit: credit can be spent but not withdrawn. */
export const CREDIT_DID = 1n;
export interface CreditRequest { amount: string; note: WirePoint; proof: WireProof }
/** `used`: this account already had its credit. `full`: today's credit has all been given out, but the sign-in worked. `backup` is its encrypted wallet, if it saved one. */
export interface FreeCredit { signature: WireSignature | null; used: boolean; full?: boolean; backup: string | null }
export interface CardOrder { id: string; url: string; expires: number; state: 'open' | 'paid' | 'expired'; signature: WireSignature | null }
/** Google puts this in its signed answer, so a sign-in only works for the note and the browser it was made for. `writer` is the hash of a secret that lets this browser store backups later, without another sign-in. */
export const googleNonce = (note: WirePoint, writer: string) => sha256Hex(`note:${note.x}:${note.y}:${writer}`);
/** `base` is the hash of the backup this one was made from. Another device may have saved since: then `current` comes back instead, to be merged. */
export interface BackupRequest { writer: string; backup: string; base: string | null; replace?: boolean }
export interface BackupResult { saved: boolean; current: string | null }

const DECIMAL = /^\d{1,78}$/;
export function big(v: unknown, what: string): bigint {
  if (typeof v !== 'string' || !DECIMAL.test(v)) throw new Error(`${what} must be a decimal string.`);
  return BigInt(v);
}
export const point = (p: unknown): Point => ({ x: big((p as WirePoint)?.x, 'x'), y: big((p as WirePoint)?.y, 'y') });
export const wirePoint = (p: Point): WirePoint => ({ x: p.x.toString(), y: p.y.toString() });
export const signature = (s: WireSignature): Signature => ({ R8x: big(s?.R8x, 'R8x'), R8y: big(s?.R8y, 'R8y'), S: big(s?.S, 'S') });
export const wireSignature = (s: Signature): WireSignature => ({ R8x: s.R8x.toString(), R8y: s.R8y.toString(), S: s.S.toString() });
export const wireSpend = (q: SpendRequest): WireSpend => ({ nullifier: q.nullifier.toString(), cmax: q.cmax.toString(), note: wirePoint(q.note), proof: q.proof });
export const wireSplit = (q: SplitRequest): WireSplit => ({ nullifier: q.nullifier.toString(), notes: [wirePoint(q.notes[0]), wirePoint(q.notes[1])], proof: q.proof });
export function parseSpend(v: WireSpend): SpendRequest {
  return { nullifier: big(v?.nullifier, 'nullifier'), cmax: big(v?.cmax, 'cmax'), note: point(v?.note), proof: parseProof(v?.proof) };
}
export function parseSplit(v: WireSplit): SplitRequest {
  if (!Array.isArray(v?.notes) || v.notes.length !== 2) throw new Error('A split needs two notes.');
  return { nullifier: big(v.nullifier, 'nullifier'), notes: [point(v.notes[0]), point(v.notes[1])], proof: parseProof(v.proof) };
}
export const spendSignals = (k: VaultKey, q: SpendRequest) => [k.domain, k.signer.x, k.signer.y, q.cmax, q.nullifier, q.note.x, q.note.y];
export const splitSignals = (k: VaultKey, q: SplitRequest) =>
  [k.domain, k.signer.x, k.signer.y, q.nullifier, q.notes[0].x, q.notes[0].y, q.notes[1].x, q.notes[1].y];

export interface Usage { prompt_tokens: number; completion_tokens: number }
/** The price of a call in micro-dollars, rounded up. Wallet and gateway both run this. */
export function costOf(price: Price, usage: Usage): bigint {
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!ok(usage?.prompt_tokens) || !ok(usage?.completion_tokens)) throw new Error('The answer has no usable token counts.');
  return (BigInt(usage.prompt_tokens) * BigInt(price.input) + BigInt(usage.completion_tokens) * BigInt(price.output) + 999n) / 1000n;
}
export const checkRefund = (k: VaultKey, note: Point, refund: bigint, s: Signature) => verifySignature(k.domain, k.signer, addBalance(note, refund), s);
