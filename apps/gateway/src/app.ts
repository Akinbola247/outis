// HTTP interface. It learns that a valid note was spent and which model was asked for. It cannot learn who asked:
// notes are unlinkable, requests arrive from the mixnet, and prompts are encrypted to the model's hardware.
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { addBalance, big, checkProof, costOf, MAX_BODY, NoteSigner, PACKED, parseSpend, parseSplit, spendSignals, splitSignals, wireSignature,
  type Artifacts, type CallRequest, type CallResponse, type GatewayInfo, type Model, type Point, type Recovered, type VaultKey } from '@outis/core';
import { EvidenceCollector, packEvidence } from './evidence.ts';
import type { VaultChain } from './chain.ts';
import type { CreditDesk } from './credit.ts';
import type { Store } from './db.ts';
import type { Provider } from './providers.ts';
import { Refused } from './refused.ts';
import type { PracticeDesk } from './practice.ts';
import type { ZecDesk } from './zcash.ts';

export interface Deps {
  store: Store; chain: VaultChain; provider: Provider; signer: NoteSigner; artifacts: Artifacts; models: Model[]; info: GatewayInfo;
  log: (m: string) => void; maxConcurrent?: number;
  /** The most that answers may cost in a day, in micro-dollars, so nobody can drain the account that pays for the models. */ aiPerDay?: bigint;
  /** Test network only: `asp` and `relayer` base URLs. */
  pool?: Record<string, string>;
  zec?: ZecDesk; credit?: CreditDesk; practice?: PracticeDesk;
}

export function createApp(d: Deps) {
  const key: VaultKey = { domain: big(d.info.domain, 'domain'), signer: d.signer.publicKey };
  const sign = (p: Point) => wireSignature(d.signer.sign(key.domain, p));
  const app = new Hono();
  let running = 0, reserved = 0n;
  const evidence = new EvidenceCollector(d.log);
  app.use('*', cors({ origin: '*', allowHeaders: ['*'], maxAge: 86_400 }));
  app.use('*', bodyLimit({ maxSize: 4_000_000 }));
  app.onError((e, c) => {
    if (e instanceof Refused) return c.json({ error: e.message }, e.status);
    d.log(`Request failed: ${e.message}`);
    return c.json({ error: 'The gateway had a problem. Your balance is safe; sync and try again.' }, 500);
  });
  const json = async (c: Context): Promise<any> => { try { return await c.req.json(); } catch { throw new Refused(400, 'Send JSON.'); } };
  const parse = <T>(f: () => T): T => { try { return f(); } catch (e) { throw new Refused(400, (e as Error).message); } };

  app.get('/v1/health', (c) => c.json({ ok: Date.now() - d.chain.lastScan < 120_000, provider: d.provider.kind }));
  app.get('/v1/info', (c) => c.json(d.info));

  /** The address this request came from, so anyone can check what we see. It is not logged or stored. */
  app.get('/v1/seen', (c) => c.json({ address: c.req.header('fly-client-ip') ?? (c.env as { incoming?: { socket: { remoteAddress?: string } } })?.incoming?.socket.remoteAddress ?? null }, 200, { 'cache-control': 'no-store' }));

  app.post('/v1/claim', async (c) => {
    const q = await json(c), did = parse(() => big(q.did, 'did'));
    const note = await d.chain.depositNote(did);
    if (!note) throw new Refused(404, 'That deposit is not onchain yet.');
    return c.json({ signature: sign(note) });
  });

  app.post('/v1/split', async (c) => {
    const wire = await json(c), q = parse(() => parseSplit(wire)), nf = q.nullifier.toString();
    const old = d.store.note(nf);
    if (old) {
      if (old.kind === 'split' && JSON.stringify(old.request.notes) === JSON.stringify(wire.notes)) return c.json({ signatures: old.signatures });
      throw new Refused(409, 'This balance was already used. Sync your wallet.');
    }
    if (!(await checkProof(d.artifacts, 'split', splitSignals(key, q), q.proof))) throw new Refused(400, 'The split proof is not valid.');
    if (await d.chain.isExiting(q.nullifier)) throw new Refused(409, 'This balance is being cashed out.');
    const signatures: [ReturnType<typeof sign>, ReturnType<typeof sign>] = [sign(q.notes[0]), sign(q.notes[1])];
    if (!d.store.claim(nf, 'split', wire, signatures)) throw new Refused(409, 'This balance was already used. Sync your wallet.');
    return c.json({ signatures });
  });

  app.post('/v1/call', async (c) => {
    const wire: CallRequest = await json(c), q = parse(() => parseSpend(wire.spend)), nf = q.nullifier.toString();
    const old = d.store.note(nf);
    if (old) {
      if (old.kind === 'spend' && old.state === 'done' && old.response && JSON.stringify(old.request.note) === JSON.stringify(wire.spend.note)) return c.json(JSON.parse(old.response));
      if (old.state === 'pending') throw new Refused(425, 'This question is still being answered.');
      throw new Refused(409, 'This balance was already used. Sync your wallet.');
    }
    if (typeof wire.body !== 'string') throw new Refused(400, 'The request has no body.');
    const asked = parse(() => JSON.parse(wire.body));
    const model = d.models.find((m) => m.id === asked?.model);
    if (!model) throw new Refused(400, 'The gateway does not offer that model.');
    if (wire.body.length > MAX_BODY) throw new Refused(400, 'That is too long for one question. Send less text.');
    if (asked.stream) throw new Refused(400, 'Streaming is not supported.');
    if (q.cmax.toString() !== model.cap) throw new Refused(400, 'The amount held does not match the price list.');
    if (running >= (d.maxConcurrent ?? 32)) throw new Refused(503, 'The gateway is busy. Try again in a moment.');
    const most = BigInt(model.cap); // set aside until the real cost is known, so many calls at once cannot pass the limit together
    if (d.aiPerDay !== undefined && d.store.spentToday() + reserved + most > d.aiPerDay) throw new Refused(503, 'Today’s limit for answers is used up. You were not charged. Try again tomorrow.');
    running++; reserved += most;
    try {
      if (!(await checkProof(d.artifacts, 'spend', spendSignals(key, q), q.proof))) throw new Refused(400, 'The payment proof is not valid.');
      if (await d.chain.isExiting(q.nullifier)) throw new Refused(409, 'This balance is being cashed out.');
      if (!d.store.claim(nf, 'spend', wire.spend)) throw new Refused(409, 'This balance was already used. Sync your wallet.');
      let upstream: CallResponse['upstream'], cost = 0n;
      try {
        upstream = await d.provider.chat(wire.headers, wire.body);
        if (upstream.status === 200) d.store.addSpent(cost = costOf(model.price, JSON.parse(upstream.body).usage));
        else d.log(`The model refused a call with status ${upstream.status}.`);
      } catch (e) {
        d.store.addSpent(most); // the caller pays nothing, but we may be billed for an answer that was cut off
        d.log(`Model call failed: ${(e as Error).message}`);
        upstream = { status: 502, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The model did not answer. You were not charged.' } }) };
      }
      if (cost > q.cmax) {
        // Our wallet limits its answers far below this, so only a changed client gets here. It pays what it agreed to and gets
        // nothing, or asking for huge answers would be a way to buy them below cost.
        cost = q.cmax;
        upstream = { status: 402, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The answer cost more than the amount held for it.' } }) };
      }
      const refund = q.cmax - cost, signature = sign(addBalance(q.note, refund));
      const response: CallResponse = { settlement: { cost: cost.toString(), refund: refund.toString(), signature }, upstream };
      d.store.settle(nf, refund.toString(), signature, JSON.stringify(response));
      return c.json(response);
    } finally { running--; reserved -= most; }
  });

  app.post('/v1/recover', async (c) => {
    const q = await json(c), row = d.store.note(parse(() => big(q.nullifier, 'nullifier')).toString());
    const out: Recovered = !row ? { state: 'unknown' } : row.state === 'pending' ? { state: 'pending' }
      : row.kind === 'split' ? { state: 'split', signatures: row.signatures }
      : { state: 'spent', cmax: row.request.cmax, settlement: { cost: (BigInt(row.request.cmax) - BigInt(row.refund)).toString(), refund: row.refund, signature: row.signature } };
    return c.json(out);
  });

  if (d.zec) {
    const zec = d.zec;
    app.post('/v1/zec', async (c) => c.json(await zec.order(await json(c))));
    app.get('/v1/zec/:id', (c) => c.json(zec.status(c.req.param('id'))));
  }

  if (d.practice) { const practice = d.practice; app.post('/v1/practice', async (c) => c.json(await practice.give(await json(c)))); }
  if (d.credit) {
    const credit = d.credit;
    app.post('/v1/credit', async (c) => c.json(await credit.free(await json(c))));
    app.post('/v1/backup', async (c) => c.json(await credit.backup(await json(c))));
    app.post('/v1/card', async (c) => c.json(await credit.card(await json(c))));
    app.get('/v1/card/:id', async (c) => c.json(await credit.cardOrder(c.req.param('id'))));
  }

  // Hardware proofs and answer signatures, relayed byte for byte. The wallet checks them itself.
  app.get('/ai/v1/*', async (c) => {
    const path = new URL(c.req.url).pathname.slice('/ai/v1'.length);
    if (!/^\/(attestation\/report|signature\/[\w-]{1,128}|model\/[\w%.\/-]{1,128})$/.test(path)) throw new Refused(404, 'Not found.');
    const query = new URL(c.req.url).searchParams, packed = query.has('packed');
    query.delete('packed');
    const r = await d.provider.evidence(path, query.toString());
    if (packed && r.status === 200) return c.body(new Uint8Array(packEvidence(await evidence.collect(r.body))), 200, { 'content-type': PACKED });
    return c.body(r.body, r.status as any, { 'content-type': r.contentType });
  });
  // The test pool's approval service and relayer, read and relay routes only, so one public host serves everything.
  for (const [name, base] of Object.entries(d.pool ?? {})) {
    app.all(`/pool/${name}/*`, async (c) => {
      const url = new URL(c.req.url), path = url.pathname.slice(`/pool/${name}`.length);
      if (!['GET', 'POST'].includes(c.req.method) || /admin|reconcile/i.test(path)) throw new Refused(404, 'Not found.');
      const r = await fetch(base + path + url.search, { method: c.req.method, body: c.req.method === 'POST' ? await c.req.text() : undefined,
        headers: c.req.method === 'POST' ? { 'content-type': 'application/json' } : {}, signal: AbortSignal.timeout(120_000) });
      return c.body(await r.text(), r.status as any, { 'content-type': r.headers.get('content-type') ?? 'application/json' });
    });
  }
  return app;
}

/** Calls cut off by a crash are refunded in full, because no answer was delivered. */
export function settleInterrupted(store: Store, signer: NoteSigner, domain: bigint) {
  for (const nf of store.pending()) {
    const row = store.note(nf);
    if (row?.kind !== 'spend') continue;
    const q = parseSpend(row.request);
    store.settle(nf, q.cmax.toString(), wireSignature(signer.sign(domain, addBalance(q.note, q.cmax))), null);
  }
}
