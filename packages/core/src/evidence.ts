// Hardware proofs in one piece. Checking a model takes some 20 requests to NEAR, Intel, AMD and NVIDIA, about 2 MB: far too slow
// through the mixnet. So the gateway collects what the check will ask for and sends it along, compressed. That gives it no power over
// the result: the check is the same, and what the vendors say is signed by them. Anything missing is fetched from the vendor itself.
import { decompress } from 'fzstd';
import { sha256Hex } from './curve.ts';
import { vouched, type VendorKey } from './nvidia.ts';

/** One vendor's answer, ready to be replayed. `sent` is the hash of the request's body, if it had one. */
export interface VendorAnswer { url: string; sent?: string; headers: Record<string, string>; body: string }
export interface Evidence { report: string; vendors: VendorAnswer[] }
export const PACKED = 'application/zstd', NVIDIA = 'https://nras.attestation.nvidia.com', NVIDIA_KEYS = `${NVIDIA}/.well-known/jwks.json`, VENDORS = ['https://api.trustedservices.intel.com/', 'https://certificates.trustedservices.intel.com/', 'https://kdsintf.amd.com/', `${NVIDIA}/`];
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** The name of the key that signed NVIDIA's verdict, from the token's header. */
export const signedWith = (verdict: string): string => JSON.parse(atob((JSON.parse(verdict)[0][1] as string).split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/'))).kid;

export class EvidenceDesk {
  readonly #known = new Map<string, Response>(); readonly #signers = new Set<string>(); readonly #keys = new Map<string, VendorKey>();
  constructor(/** Decides whether NVIDIA vouches for a key. Tests replace it. */ private readonly trust: (k: VendorKey) => Promise<boolean> = vouched) {}
  /** Fetches a report and keeps what came with it. */
  async report(url: string, init: RequestInit | undefined, transport: typeof fetch): Promise<Response> {
    const r = await transport(`${url}&packed=1`, init);
    if (r.headers.get('content-type') !== PACKED) return r;
    const e = JSON.parse(new TextDecoder().decode(decompress(new Uint8Array(await r.arrayBuffer())))) as Evidence;
    for (const v of e.vendors) {
      if (!VENDORS.some((x) => v.url.startsWith(x))) continue;
      // Whoever has the key can make up a verdict, so ours to give is only a key that NVIDIA vouches for.
      if (v.url === NVIDIA_KEYS) { for (const k of JSON.parse(atob(v.body)).keys as VendorKey[]) if (await this.trust(k)) this.#keys.set(k.kid, k); continue; }
      this.#known.set(v.url + (v.sent ?? ''), new Response(bytes(v.body), { headers: v.headers }));
      if (v.sent) this.#signers.add(signedWith(atob(v.body)));
    }
    // Asked here and not by the check itself, which allows five seconds. That is too short through the mixnet.
    if (this.#missing()) await transport(NVIDIA_KEYS).then((a) => a.json()).then((a: { keys: VendorKey[] }) => { for (const k of a.keys) this.#keys.set(k.kid, k); }).catch(() => {});
    return new Response(e.report, { headers: { 'content-type': 'application/json' } });
  }
  #missing() { return [...this.#signers].some((k) => !this.#keys.has(k)); }
  /** A vendor's answer that is already here, or nothing. */
  async vendor(url: string, body: string | undefined): Promise<Response | undefined> {
    if (url === NVIDIA_KEYS) return this.#signers.size && !this.#missing() ? Response.json({ keys: [...this.#keys.values()].map(({ x5c, ...k }) => k) }) : undefined;
    return this.#known.get(url + (body === undefined ? '' : sha256Hex(body)))?.clone();
  }
}
