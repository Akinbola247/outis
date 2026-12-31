// Where answers come from. `near` runs models in attested hardware. `test` is a stand-in for local work and says so.
import { privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';
import { costOf, MAX_BODY, sha256Hex, type Model } from '@outis/core';

export interface Answer { status: number; contentType: string; body: string }
export interface Provider {
  kind: 'near' | 'test'; testSigner: Hex | null;
  models(): Promise<Model[]>;
  chat(headers: Record<string, string>, body: string): Promise<Answer>;
  /** Read-only passthrough for hardware proofs and answer signatures. */
  evidence(path: string, query: string): Promise<Answer>;
}
const FORWARD = /^(x-signing-algo|x-client-pub-key|x-model-pub-key|x-encryption-version|x-encrypt-all-fields|x-key-mode|x-no-aliasing)$/;
export const cleanHeaders = (h: Record<string, string>) =>
  Object.fromEntries(Object.entries(h ?? {}).filter(([k, v]) => FORWARD.test(k.toLowerCase()) && typeof v === 'string' && v.length < 16_384));
const PATIENCE = 75_000, LONGEST = 16_384;
/**
 * The most a call can cost, rounded up to a cent, so every call to a model holds the same amount.
 * Encrypted prompts are written in hex, two characters per byte, and a token is at least one byte.
 * The gateway cannot see what answer length was asked for. It cuts calls off after `PATIENCE`, which no model fills with this many tokens.
 */
const capFor = (price: Model['price'], context: number, output: number) => {
  const worst = costOf(price, { prompt_tokens: Math.min(context, MAX_BODY / 2), completion_tokens: Math.min(output, LONGEST) });
  return (((worst + 9_999n) / 10_000n) * 10_000n).toString();
};

export function nearProvider(apiKey: string, wanted: string[], marginBps: number, base = 'https://cloud-api.near.ai/v1'): Provider {
  const call = async (path: string, init: RequestInit = {}, ms = PATIENCE): Promise<Answer> => {
    const r = await fetch(base + path, { ...init, signal: AbortSignal.timeout(ms) });
    return { status: r.status, contentType: r.headers.get('content-type') ?? 'application/json', body: await r.text() };
  };
  const auth = { authorization: `Bearer ${apiKey}` };
  return {
    kind: 'near', testSigner: null,
    async models() {
      const { models } = JSON.parse((await call('/model/list?limit=200', {}, 20_000)).body) as { models: any[] };
      return wanted.map((id) => {
        const m = models.find((x) => x.modelId === id);
        if (!m?.metadata?.attestationSupported) throw new Error(`${id} is not available in attested hardware.`);
        const rate = (c: any) => Math.ceil((c.amount * 10 ** (9 - c.scale) * (10_000 + marginBps)) / 10_000);
        const price = { input: rate(m.inputCostPerToken), output: rate(m.outputCostPerToken) };
        const context = m.metadata.contextLength;
        return { id, name: m.metadata.modelDisplayName ?? id, price, contextLength: context, cap: capFor(price, context, m.metadata.maxOutputLength ?? context) };
      });
    },
    // The status is all that is logged. 402 means the account at NEAR has run out of credit.
    chat: (headers, body) => call('/chat/completions', {
      method: 'POST', body, headers: { ...cleanHeaders(headers), ...auth, 'content-type': 'application/json', 'accept-encoding': 'identity' },
    }),
    evidence: (path, query) => call(path + (query ? `?${query}` : ''), { headers: auth }, 60_000),
  };
}

export function testProvider(key: Hex): Provider {
  const account = privateKeyToAccount(key), signatures = new Map<string, object>();
  const json = (status: number, v: unknown): Answer => ({ status, contentType: 'application/json', body: JSON.stringify(v) });
  const price = { input: 88, output: 550 };
  return {
    kind: 'test', testSigner: account.address,
    models: async () => [{ id: 'outis/test-model', name: 'Test model (not private)', price, contextLength: 32_768, cap: capFor(price, 32_768, 8_192) }],
    async chat(_h, body) {
      const q = JSON.parse(body), last = String(q.messages?.at(-1)?.content ?? '');
      if (last === '/huge') return json(200, { id: 'test-huge', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1_000_000 } });
      if (last === '/fail') return json(500, { error: { message: 'The test model was asked to fail.' } });
      const content = `**This is a test answer. No AI model ran.** You wrote ${last.length} characters.\n\nThe payment was real: a zero-knowledge proof covered it, and your browser checked the bill before showing you this. Open “Who saw this?” to see exactly what reached us.`;
      const id = `test-${crypto.randomUUID()}`;
      const a = json(200, {
        id, object: 'chat.completion', model: q.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { prompt_tokens: Math.ceil(body.length / 4), completion_tokens: Math.ceil(content.length / 4) },
      });
      const text = `${q.model}:${sha256Hex(body)}:${sha256Hex(a.body)}`;
      signatures.set(id, { text, signature: await account.signMessage({ message: text }), signing_address: account.address, signing_algo: 'ecdsa' });
      if (signatures.size > 1000) signatures.delete(signatures.keys().next().value!);
      return a;
    },
    async evidence(path) {
      const s = signatures.get(path.replace('/signature/', ''));
      return s ? json(200, s) : json(404, { error: 'No such signature.' });
    },
  };
}
