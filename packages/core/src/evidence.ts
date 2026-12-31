// Hardware proofs in one piece. Checking a model takes some 20 requests to NEAR, Intel, AMD and NVIDIA, about 2 MB: far too slow
// through the mixnet. So the gateway collects what the check will ask for and sends it along, compressed. That gives it no power over
// the result: the check is the same, and what the vendors say is signed by them. Anything missing is fetched from the vendor itself.
import { decompress } from 'fzstd';
import { sha256Hex } from './curve.ts';

/** One vendor's answer, ready to be replayed. `sent` is the hash of the request's body, if it had one. */
export interface VendorAnswer { url: string; sent?: string; headers: Record<string, string>; body: string }
export interface Evidence { report: string; vendors: VendorAnswer[] }
export interface VendorKeys { keys: { kid: string }[] }
export const PACKED = 'application/zstd', NVIDIA = 'https://nras.attestation.nvidia.com', NVIDIA_KEYS = `${NVIDIA}/.well-known/jwks.json`, VENDORS = ['https://api.trustedservices.intel.com/', 'https://certificates.trustedservices.intel.com/', 'https://kdsintf.amd.com/', `${NVIDIA}/`];
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** The key that signed NVIDIA's verdict, from the token's header. */
const signedWith = (verdict: string): string => JSON.parse(atob((JSON.parse(verdict)[0][1] as string).split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/'))).kid;

export class EvidenceDesk {
  readonly #known = new Map<string, Response>(); readonly #signers = new Set<string>();
  /** `keys` are NVIDIA's, shipped with the app. They must never come from the gateway, which could then forge a verdict. */
  constructor(private readonly keys?: () => Promise<VendorKeys>) {}
  /** Fetches a report and keeps what came with it. */
  async report(url: string, init: RequestInit | undefined, transport: typeof fetch): Promise<Response> {
    const r = await transport(`${url}&packed=1`, init);
    if (r.headers.get('content-type') !== PACKED) return r;
    const e = JSON.parse(new TextDecoder().decode(decompress(new Uint8Array(await r.arrayBuffer())))) as Evidence;
    for (const v of e.vendors) {
      if (!VENDORS.some((x) => v.url.startsWith(x)) || v.url === NVIDIA_KEYS) continue;
      this.#known.set(v.url + (v.sent ?? ''), new Response(bytes(v.body), { headers: v.headers }));
      if (v.sent) this.#signers.add(signedWith(atob(v.body)));
    }
    return new Response(e.report, { headers: { 'content-type': 'application/json' } });
  }
  /** A vendor's answer that is already here, or nothing. */
  async vendor(url: string, body: string | undefined): Promise<Response | undefined> {
    if (url === NVIDIA_KEYS) {
      const keys = this.#signers.size ? await this.keys?.() : undefined;
      return keys && [...this.#signers].every((k) => keys.keys.some((x) => x.kid === k)) ? Response.json(keys) : undefined; // NVIDIA has new keys: ask it
    }
    return this.#known.get(url + (body === undefined ? '' : sha256Hex(body)))?.clone();
  }
}
