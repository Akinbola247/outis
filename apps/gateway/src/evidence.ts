// Collects the vendor answers that a wallet needs to check a hardware report, so it does not have to fetch each through the mixnet.
import { zstdCompressSync, constants as z } from 'node:zlib';
import { parseModelCollateralParams } from '@nearai/inference-sdk';
import { NVIDIA, NVIDIA_KEYS, sha256Hex, signedWith, type Evidence, type VendorAnswer, type VendorKey } from '@outis/core';

const INTEL = 'https://api.trustedservices.intel.com', AMD = 'https://kdsintf.amd.com', KEEP = 3_600_000;
const intel = ({ fmspc, ca }: { fmspc: string; ca: string }) => [`${INTEL}/sgx/certification/v4/pckcrl?ca=${ca}&encoding=der`, `${INTEL}/tdx/certification/v4/tcb?fmspc=${fmspc.toUpperCase()}`,
  `${INTEL}/tdx/certification/v4/qe/identity?update=standard`, 'https://certificates.trustedservices.intel.com/IntelSGXRootCA.der'];
/** What the wallet's check reads beside the body: the certificates that Intel puts in headers. */
const HEADERS = /^(content-type|(sgx|tcb)-[\w-]+)$/i;

export class EvidenceCollector {
  readonly #kept = new Map<string, { until: number; answer: Promise<VendorAnswer | undefined> }>();
  constructor(private readonly log: (m: string) => void = () => {}) {}
  async #ask(url: string, body?: string): Promise<VendorAnswer | undefined> {
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((r) => setTimeout(r, 2500)); // AMD turns away callers that come too fast
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000), ...(body === undefined ? {} : { method: 'POST', body, headers: { 'content-type': 'application/json' } }) }).catch(() => undefined);
      if (!r?.ok) continue;
      let b = Buffer.from(await r.arrayBuffer());
      if (body !== undefined) b = Buffer.from(JSON.stringify([JSON.parse(b.toString())[0]])); // the overall verdict, without the one for each part
      return { url, headers: Object.fromEntries([...r.headers].filter(([k]) => HEADERS.test(k))), body: b.toString('base64'), ...(body === undefined ? {} : { sent: sha256Hex(body) }) };
    }
    this.log(`No answer from ${new URL(url).host}. Wallets will ask it themselves.`);
    return undefined;
  }
  /** Revocation lists and certificates are the same for everyone and change rarely. */
  #record(url: string) {
    const old = this.#kept.get(url);
    if (old && old.until > Date.now()) return old.answer;
    const answer = this.#ask(url);
    this.#kept.set(url, { until: Date.now() + KEEP, answer });
    void answer.then((a) => { if (!a) this.#kept.delete(url); });
    return answer;
  }
  #keys: VendorKey[] = [];
  /** The keys behind these verdicts, each with NVIDIA's certificate, which the wallet checks. Only those: the whole list is 350 KB. */
  async #signers(verdicts: VendorAnswer[]): Promise<VendorAnswer | undefined> {
    const names = new Set(verdicts.map((v) => signedWith(Buffer.from(v.body, 'base64').toString()))), have = () => this.#keys.filter((k) => names.has(k.kid));
    if (!names.size) return undefined;
    if (have().length < names.size) { const a = await this.#ask(NVIDIA_KEYS); if (a) this.#keys = JSON.parse(Buffer.from(a.body, 'base64').toString()).keys; } // NVIDIA adds new ones every few hours
    return { url: NVIDIA_KEYS, headers: {}, body: Buffer.from(JSON.stringify({ keys: have().map((k) => ({ ...k, x5c: k.x5c?.slice(0, 1) })) })).toString('base64') };
  }
  async #needs(m: any): Promise<string[]> {
    const p = await parseModelCollateralParams({ intelQuote: m.intel_quote ?? '', dstackAttestation: m.dstack_attestation, composeManagerAttestation: m.compose_manager_attestation && { intelQuote: m.compose_manager_attestation.quote } } as any);
    return [...(p.cpu.kind === 'intel' ? intel(p.cpu) : [p.cpu.crlPath, p.cpu.vcekPath, p.cpu.chainPath].flatMap((x) => (x ? [AMD + x] : []))), ...(p.composeManager ? intel(p.composeManager) : [])];
  }
  async collect(report: string): Promise<Evidence> {
    try {
      const r = JSON.parse(report), models = (r.model_attestations ?? []) as any[];
      const urls = new Set((await Promise.all([...(models.length ? [] : [r.gateway_attestation]), ...models].filter(Boolean).map((m) => this.#needs(m)))).flat());
      const verdicts = Promise.all(models.flatMap((m) => (m.nvidia_payload ? [this.#ask(`${NVIDIA}/v3/attest/gpu`, m.nvidia_payload)] : []))).then((a) => a.filter((x) => x !== undefined));
      const answers = (await Promise.all([...[...urls].map((u) => this.#record(u)), verdicts, verdicts.then((v) => this.#signers(v))])).flat();
      return { report, vendors: answers.filter((a) => a !== undefined) };
    } catch (e) {
      this.log(`Could not collect hardware evidence: ${(e as Error).message}`);
      return { report, vendors: [] }; // the report alone is enough; the wallet does the rest
    }
  }
}
/** Machines running the same model send nearly the same report, up to a megabyte apart, so the window has to be that large. */
export const packEvidence = (e: Evidence) => zstdCompressSync(JSON.stringify(e), { params: { [z.ZSTD_c_compressionLevel]: 12, [z.ZSTD_c_windowLog]: 21 } });
