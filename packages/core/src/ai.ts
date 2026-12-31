// Asks a question privately, pays for it, and checks the bill.
// The NEAR SDK verifies the model's hardware, encrypts the prompt to it and checks the signed answer.
// We point it at our gateway and swap its chat request for a paid one.
import { InferenceClient } from '@nearai/inference-sdk';
import { recoverMessageAddress } from 'viem';
import { sha256Hex } from './curve.ts';
import { EvidenceDesk, VENDORS, type VendorKeys } from './evidence.ts';
import type { Note } from './notes.ts';
import type { OutisClient, Paid } from './client.ts';
import { costOf, MAX_OUTPUT, type Model, type Usage } from './wire.ts';

export interface Message { role: 'system' | 'user' | 'assistant'; content: string }
/** What the gateway was given for one answer, taken from the request itself. */
export interface Sent { nullifier: string; bytes: number; /** The start of the question as it travelled. */ question: string; /** True if the question left as readable text, as it does with the test model. */ readable: boolean }
export interface Receipt {
  model: string; id: string; usage: Usage; cost: string; held: string; refund: string;
  /** `hardware`: signed by the attested machine that ran the model. `test`: the local stand-in, which proves nothing. */
  signedBy: 'hardware' | 'test'; signer: string; requestHash: string; responseHash: string; checkedAt: number;
  sent?: Sent;
}
export interface Reply { text: string; note: Note; receipt: Receipt }
export class CallFailed extends Error {
  constructor(message: string, /** Always the note to use next. */ readonly note: Note, readonly charged: bigint) { super(message); }
}
export interface Purse { get(): Note; set(n: Note): void | Promise<void> }

/** Checks a charge against the published price and the token counts the model reported. */
export function checkBill(model: Model, paid: Paid): Usage {
  const usage = JSON.parse(paid.upstream.body).usage as Usage;
  const due = costOf(model.price, usage), limit = paid.cmax;
  if (paid.cost !== (due > limit ? limit : due)) throw new Error(`Overcharged: the answer cost ${due}, but ${paid.cost} was taken.`);
  return { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens };
}

/** Looks at the request that really left, instead of repeating what should have happened. */
export function whatWasSent(body: string, nullifier: string, asked: string): Sent {
  const all = JSON.parse(body), q = all.encrypted_request ?? all.messages?.at?.(-1)?.content, question = typeof q === 'string' ? q : body;
  return { nullifier, bytes: new TextEncoder().encode(body).length, question: question.slice(0, 160), readable: question === asked || (asked.length > 11 && body.includes(JSON.stringify(asked).slice(1, -1))) };
}
/** Asks for the answer and little else: models that think at length first bill for every hidden word. Small models also make up sources, so they are told to name none. */
export const BRIEF = 'Answer directly and briefly, in under 200 words unless the question needs or asks for more. Never name a court case, study or article that the user did not mention; say what to look up instead.';
/** How each model is told to think less. They differ, and a setting the model does not know is ignored without a word. */
const THRIFT: [RegExp, object][] = [[/^z-ai\/glm/, { reasoning_effort: 'low' }], [/^(deepseek-ai|Qwen)\//, { chat_template_kwargs: { thinking: false, enable_thinking: false } }]];
export const thrift = (model: string): object => THRIFT.find(([m]) => m.test(model))?.[1] ?? {};
const post = (i: RequestInfo | URL, o?: RequestInit) => new Request(i, o);
/**
 * Routes one page's global `fetch` through `transport`, and turns model requests into paid ones.
 * Replacing the global means no library can send traffic around the mixnet.
 */
export class PrivateAI {
  readonly #client: OutisClient; readonly #near: InferenceClient; readonly #base: string; readonly #evidence: EvidenceDesk;
  #job?: { purse: Purse; paid?: Paid; body?: string };
  #queue: Promise<unknown> = Promise.resolve();
  constructor(client: OutisClient, /** NVIDIA's signing keys, shipped with the app. Without them they are fetched from NVIDIA. */ keys?: () => Promise<VendorKeys>) {
    this.#evidence = new EvidenceDesk(keys);
    this.#client = client;
    this.#base = `${client.url}/ai/v1`;
    this.#near = new InferenceClient({ baseUrl: this.#base, apiKey: 'outis', e2ee: true });
  }
  /** Wraps a transport. Install the result as `globalThis.fetch` before the first question. */
  wrap(transport: typeof fetch): typeof fetch {
    return async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith(`${this.#base}/attestation/report?`)) return this.#evidence.report(url, init, transport);
      if (VENDORS.some((v) => url.startsWith(v))) return (await this.#evidence.vendor(url, typeof init?.body === 'string' ? init.body : undefined)) ?? transport(input, init);
      if (url !== `${this.#base}/chat/completions`) return transport(input, init);
      const job = this.#job;
      if (!job) throw new Error('A model request was made without a payment.');
      const q = post(input, init), headers: Record<string, string> = {};
      q.headers.forEach((v, k) => { if (k !== 'authorization') headers[k] = v; });
      const body = await q.text(), model = JSON.parse(body).model as string;
      job.body = body;
      job.paid = await this.#client.pay(job.purse.get(), model, headers, body);
      await job.purse.set(job.paid.note);
      const u = job.paid.upstream;
      return new Response(u.body, { status: u.status, headers: { 'content-type': u.contentType } });
    };
  }
  /** Checks the hardware behind a model. Cached for an hour by the SDK. */
  async verify(model: string) {
    if ((await this.#client.info()).provider === 'test') return null;
    const r = await this.#near.verify(model);
    return { machines: r.models.length, verifiedAt: r.verifiedAt };
  }
  /** One question at a time: each payment uses up the note the last one returned. */
  ask(purse: Purse, model: string, messages: Message[], maxTokens = MAX_OUTPUT): Promise<Reply> {
    const run = this.#queue.then(() => this.#ask(purse, model, messages, maxTokens));
    this.#queue = run.catch(() => {});
    return run;
  }
  async #ask(purse: Purse, modelId: string, messages: Message[], max_tokens: number): Promise<Reply> {
    const [info, model] = await Promise.all([this.#client.info(), this.#client.model(modelId)]);
    const job: { purse: Purse; paid?: Paid; body?: string } = (this.#job = { purse });
    try {
      const { text, id, signer } = info.provider === 'near'
        ? await this.#hardware(modelId, messages, max_tokens) : await this.#test(info.testSigner!, modelId, messages, max_tokens);
      const paid = job.paid!, usage = checkBill(model, paid);
      return { text, note: paid.note, receipt: {
        model: modelId, id, usage, cost: paid.cost.toString(), held: paid.cmax.toString(), refund: paid.refund.toString(),
        signedBy: info.provider === 'near' ? 'hardware' : 'test', signer, requestHash: this.#hash, responseHash: sha256Hex(paid.upstream.body), checkedAt: Date.now(),
        sent: whatWasSent(job.body!, paid.nullifier, messages.at(-1)!.content),
      } };
    } catch (e) {
      if (job.paid) throw new CallFailed((e as Error).message, job.paid.note, job.paid.cost);
      throw e;
    } finally { this.#job = undefined; }
  }
  #hash = '';
  async #hardware(model: string, messages: Message[], max_tokens: number) {
    const done = await this.#near.chat.completions.create({ model, messages: [{ role: 'system', content: BRIEF }, ...messages], max_tokens, ...thrift(model) });
    const proof = await this.#near.verifyResponse(done.id);
    if (proof.signatureKind !== 'provider_tee') throw new Error('The answer was not signed by the model hardware.');
    this.#hash = proof.signature.signedText.split(':').at(-2) ?? '';
    const c = done.choices[0], said = c?.message.content;
    if (!said) throw new Error('The model used up its answer length without answering. Try a shorter question.');
    return { text: c.finish_reason === 'length' ? `${said}…\n\n*Cut off at the length limit. Say “go on” for the rest.*` : said, id: done.id, signer: proof.signature.signer.signingAddress };
  }
  async #test(expected: string, model: string, messages: Message[], max_tokens: number) {
    const body = JSON.stringify({ model, messages, max_tokens });
    const r = await globalThis.fetch(`${this.#base}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const raw = await r.text(), done = JSON.parse(raw);
    if (!r.ok) throw new Error(done.error?.message ?? 'The model failed.');
    const s = await (await globalThis.fetch(`${this.#base}/signature/${done.id}`)).json();
    this.#hash = sha256Hex(body);
    const text = `${model}:${this.#hash}:${sha256Hex(raw)}`;
    const signer = await recoverMessageAddress({ message: text, signature: s.signature });
    if (signer.toLowerCase() !== expected.toLowerCase()) throw new Error('The answer signature does not match.');
    return { text: done.choices[0].message.content as string, id: done.id as string, signer };
  }
}
