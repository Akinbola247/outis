// Talks to an Outis gateway through whatever `fetch` it is given. In the app that is the Nym mixnet.

import { accept, nullifier, proveIssue, proveSpend, proveSplit, type Note, type VaultKey } from './notes.ts';
import type { Prover } from './prove.ts';
import { sha256Hex } from './curve.ts';
import { big, point, signature, wireSpend, wireSplit, wirePoint, type BackupRequest, type BackupResult, type CallRequest, type CallResponse, type CardOrder, type FreeCredit, type GatewayInfo, type Model, type Recovered, type WireSignature, type ZecOrder, type ZecOrderRequest } from './wire.ts';

export class GatewayError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export interface Paid { nullifier: string; note: Note; cost: bigint; refund: bigint; cmax: bigint; upstream: CallResponse['upstream'] }
export interface Allowance { child: Note; rest: Note }

export class OutisClient {
  readonly url: string;
  #info?: GatewayInfo;
  constructor(url: string, private readonly fetcher: typeof fetch, private readonly prover: Prover) { this.url = url.replace(/\/$/, ''); }

  /** Every call can be repeated safely: the gateway answers a repeated payment or split with the stored result. */
  async #send<T>(path: string, body?: unknown, tries = 4, busy: number[] = []): Promise<T> {
    for (let i = 1; ; i++) {
      try { return await this.#once<T>(path, body); } catch (e) {
        const again = !(e instanceof GatewayError) || [502, 504, ...busy].includes(e.status);
        if (!again || i >= tries) throw e;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** (i - 1)));
      }
    }
  }
  async #once<T>(path: string, body?: unknown): Promise<T> {
    const r = await this.fetcher(this.url + path, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const text = await r.text();
    let json: any; try { json = JSON.parse(text); } catch { throw new GatewayError(r.status, 'The gateway sent an unreadable answer.'); }
    if (!r.ok) throw new GatewayError(r.status, json.error ?? `The gateway answered ${r.status}.`);
    return json;
  }
  async info(): Promise<GatewayInfo> { return (this.#info ??= await this.#send<GatewayInfo>('/v1/info')); }
  async key(): Promise<VaultKey> { const i = await this.info(); return { domain: big(i.domain, 'domain'), signer: point(i.signer) }; }
  async model(id: string): Promise<Model> {
    const m = (await this.info()).models.find((x) => x.id === id);
    if (!m) throw new Error(`The gateway does not offer ${id}.`);
    return m;
  }

  /** Collects the operator's signature on the first note of a deposit. */
  async claim(note: Note): Promise<Note> {
    const r = await this.#send<{ signature: WireSignature }>('/v1/claim', { did: note.did.toString() });
    return accept(await this.key(), note, signature(r.signature));
  }
  async split(note: Note, amount: bigint, childSeed?: string): Promise<Allowance> {
    const key = await this.key(), s = await proveSplit(this.prover, key, note, amount, childSeed);
    const r = await this.#send<{ signatures: [WireSignature, WireSignature] }>('/v1/split', wireSplit(s.request));
    return { child: accept(key, s.child, signature(r.signatures[0])), rest: accept(key, s.rest, signature(r.signatures[1])) };
  }
  /** Pays for one AI request. The note is replaced by the one returned, even when the model fails. */
  async pay(note: Note, model: string, headers: Record<string, string>, body: string): Promise<Paid> {
    const key = await this.key(), cmax = big((await this.model(model)).cap, 'cap');
    const { request, settle } = await proveSpend(this.prover, key, note, cmax);
    const r = await this.#send<CallResponse>('/v1/call', { spend: wireSpend(request), headers, body } satisfies CallRequest, 6, [425, 503]);
    const refund = big(r.settlement.refund, 'refund');
    return { nullifier: request.nullifier.toString(), note: accept(key, settle(refund), signature(r.settlement.signature)), cost: cmax - refund, refund, cmax, upstream: r.upstream };
  }
  /** Follows a note through calls whose answers were lost, or that an Allowance holder made. */
  async sync(note: Note): Promise<{ note: Note; spent: bigint; calls: number; state: 'ready' | 'pending' | 'split' }> {
    const key = await this.key();
    let spent = 0n, calls = 0;
    for (;;) {
      const r = await this.#send<Recovered>('/v1/recover', { nullifier: nullifier(note).toString() });
      if (r.state === 'unknown') return { note, spent, calls, state: 'ready' };
      if (r.state !== 'spent') return { note, spent, calls, state: r.state };
      const cost = big(r.cmax, 'cmax') - big(r.settlement.refund, 'refund');
      if (cost < 0n || cost > note.bal) throw new Error('The gateway reported an impossible charge.');
      note = accept(key, { seed: note.seed, did: note.did, index: note.index + 1, bal: note.bal - cost }, signature(r.settlement.signature));
      spent += cost; calls++;
    }
  }
  /** Asks for the free credit. `idToken` is Google's answer, needed unless the gateway gives credit to anyone. */
  async freeCredit(note: Note, idToken?: string, writer?: string): Promise<{ note: Note | null; full: boolean; backup: string | null }> {
    const { proof, note: p } = await proveIssue(this.prover, note);
    const r = await this.#send<FreeCredit>('/v1/credit', { amount: note.bal.toString(), note: wirePoint(p), proof, idToken, writer: writer && sha256Hex(writer) });
    return { note: r.signature && accept(await this.key(), note, signature(r.signature)), full: !!r.full, backup: r.backup };
  }
  /** Stores an encrypted wallet with the Google account that `writer` was signed in with. The gateway cannot read it. */
  saveBackup(q: BackupRequest): Promise<BackupResult> { return this.#send('/v1/backup', q); }
  /** Opens a card payment. Safe to repeat: the same note always gets the same order. */
  async orderCard(note: Note): Promise<CardOrder> {
    const { proof, note: p } = await proveIssue(this.prover, note);
    return this.#send('/v1/card', { amount: note.bal.toString(), note: wirePoint(p), proof });
  }
  async cardOrder(id: string, note: Note): Promise<{ state: CardOrder['state']; note: Note | null }> {
    const o = await this.#send<CardOrder>(`/v1/card/${id}`);
    return { state: o.state, note: o.signature && accept(await this.key(), note, signature(o.signature)) };
  }
  /** Asks for a deposit paid in shielded ZEC. Safe to repeat: the same deposit always gets the same order. */
  orderZec(q: ZecOrderRequest): Promise<ZecOrder> { return this.#send('/v1/zec', q); }
  zecOrder(id: string): Promise<ZecOrder> { return this.#send(`/v1/zec/${id}`); }
  /** Test network only. Safe to repeat: an address that already has BNB gets no more. */
  practiceBnb(to: string, value: bigint): Promise<{ sent: boolean }> { return this.#send('/v1/practice', { to, value: value.toString() }); }
}
