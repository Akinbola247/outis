// A wallet, a gateway and a real contract, talking over HTTP. Only the AI model is a stand-in.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Address } from 'viem';
import { CallFailed, commitment, costOf, createProver, CREDIT_DID, googleNonce, MAX_BODY, newSeed, NoteSigner, nullifier, OutisClient, ownerHash, ownerSecret, PrivateAI, proveExit, proveIssue, sha256Hex,
  proveSpend, testUsdAbi, wirePoint, toSolidity, vaultAbi, wireSpend, type Note } from '@outis/core';
import { nodeArtifacts } from '@outis/core/node';
import { deployContract, deployVault } from '../../../scripts/lib/deploy.ts';
import { startAnvil } from '../../../packages/core/test/anvil.ts';
import { nearProvider, testProvider } from '../src/providers.ts';
import { createApp, settleInterrupted } from '../src/app.ts';
import { VaultChain } from '../src/chain.ts';
import { Store } from '../src/db.ts';
import { startGateway } from '../src/server.ts';
import { stripe } from '../src/credit.ts';
import { jsonIn, syncError, ZingoWallet, type Payment } from '../src/zcash.ts';

const U = 1_000_000n, HOUR = 3600, MODEL = 'outis/test-model', URL_ = 'http://127.0.0.1:18787';
const OP_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const prover = createProver(nodeArtifacts), secret = newSeed(), realFetch = globalThis.fetch;
let chain: Awaited<ReturnType<typeof startAnvil>>, vault: Address, usd: Address, gw: Awaited<ReturnType<typeof startGateway>>;
const provider = testProvider(OP_KEY), client = new OutisClient(URL_, realFetch, prover), ai = new PrivateAI(client);
const logs: string[] = [], zecPaid: Payment[] = []; let zecPrice = 50_000_000n; // $50
let zecDown = false;
const pay = (order: string[], zat: bigint, o: Partial<Payment> = {}) => { zecPaid.push({ txid: `t${zecPaid.length}`, zat, memos: order, confirmations: 5, time: Date.now() / 1000, ...o }); return zecPaid.at(-1)!; };
const google = await generateKeyPair('RS256'), CLIENT = 'outis.apps.googleusercontent.com';
const idToken = (sub: string, nonce: string, o: { aud?: string; iss?: string; exp?: string; key?: CryptoKey } = {}) => new SignJWT({ nonce }).setProtectedHeader({ alg: 'RS256', kid: 'k1' })
  .setSubject(sub).setIssuer(o.iss ?? 'https://accounts.google.com').setAudience(o.aud ?? CLIENT).setIssuedAt().setExpirationTime(o.exp ?? '1h').sign(o.key ?? google.privateKey);
/** Stands in for Stripe's API, over real HTTP. */
const sessions = new Map<string, any>(); let shop: Server;
const user = () => chain.wallet(1);
const tx = async (functionName: string, args: unknown[], address = vault, abi: any = vaultAbi) => {
  const { request } = await chain.pub.simulateContract({ address, abi, functionName, args, account: user().account } as any);
  return chain.pub.waitForTransactionReceipt({ hash: await user().writeContract(request as any) });
};

beforeAll(async () => {
  chain = await startAnvil(18546);
  const op = chain.wallet(0);
  usd = await deployContract(chain.pub, op, 'TestUSD');
  ({ vault } = await deployVault(chain.pub, op, { token: usd, scale: 10n ** 12n, minDeposit: U, maxDeposit: 1000n * U, maxTotal: 100_000n * U,
    window: HOUR, life: 30 * 86400, operator: op.account.address, signer: new NoteSigner(secret).publicKey }));
  await tx('mint', [user().account.address, 10n ** 22n], usd, testUsdAbi);
  await tx('approve', [vault, 10n ** 30n], usd, testUsdAbi);
  shop = createServer((q, r) => {
    let b = ''; q.on('data', (d) => { b += d; }).on('end', () => {
      const f = new URLSearchParams(b), id = q.url!.split('/')[4] ?? `cs_${sessions.size + 1}`;
      if (q.method === 'POST') sessions.set(id, { id, url: `https://checkout.stripe.test/${id}`, status: 'open', payment_status: 'unpaid', form: Object.fromEntries(f) });
      r.writeHead(sessions.has(id) && q.headers.authorization === 'Bearer sk_test_x' ? 200 : 401).end(JSON.stringify(sessions.get(id) ?? { error: { message: 'no' } }));
    });
  }).listen(18788);
  gw = await startGateway({ port: 18787, database: ':memory:', rpcUrl: 'http://127.0.0.1:18546', chainId: 31337, vault, funder: null, fromBlock: 0n,
    operatorKey: OP_KEY, noteSigningKey: secret, provider, scanMs: 300,
    zcash: { network: 'test', confirmations: 2, pollMs: 200, price: async () => zecPrice, wallet: { address: async () => 'utest1gateway', payments: async () => { if (zecDown) throw new Error('could not read the chain'); return zecPaid; } } }, 
    practicePerDay: 2, credit: { free: U / 4n, freePerDay: 5, open: false, google: { clientId: CLIENT, keys: createLocalJWKSet({ keys: [{ ...(await exportJWK(google.publicKey)), kid: 'k1', alg: 'RS256' }] }) }, stripe: stripe('sk_test_x', 'https://outis.test', 'http://127.0.0.1:18788') },
    log: (m) => logs.push(m) });
  const { request } = await chain.pub.simulateContract({ address: usd, abi: testUsdAbi, functionName: 'mint', args: [op.account.address, 10n ** 20n], account: op.account }); // $100 to front ZEC orders
  await chain.pub.waitForTransactionReceipt({ hash: await op.writeContract(request) });
  globalThis.fetch = ai.wrap(realFetch);
}, 60_000);
afterAll(() => { globalThis.fetch = realFetch; gw?.stop(); shop?.close(); chain?.stop(); });

async function fund(amount = 10n * U) {
  const seed = newSeed(), oh = ownerHash(seed, 1n);
  const did = await chain.pub.readContract({ address: vault, abi: vaultAbi, functionName: 'depositId', args: [user().account.address, oh, 1n] });
  const first: Note = { seed, did, index: 0, bal: amount }, { proof, note } = await proveIssue(prover, first);
  await tx('deposit', [amount, oh, 1n, note.x, note.y, toSolidity(proof)]);
  return { note: await client.claim(first), first, owner: ownerSecret(seed, 1n) };
}
const purse = (n: Note) => { const p = { n, get: () => p.n, set: (x: Note) => { p.n = x; } }; return p; };
const ask = (p: ReturnType<typeof purse>, content: string) => ai.ask(p, MODEL, [{ role: 'user', content }]);
const exit = async (n: Note, owner: bigint) => {
  const e = await proveExit(prover, await client.key(), n, owner, '0x00000000000000000000000000000000000000ee');
  await tx('startExit', [e.did, e.balance, e.nullifier, e.to, toSolidity(e.proof)]);
  return e.nullifier;
};
const isOpen = async (nf: bigint) => (await chain.pub.readContract({ address: vault, abi: vaultAbi, functionName: 'exits', args: [nf] }))[2] !== 0n;
const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

test('asks, pays the exact price and gets a checked receipt', async () => {
  const p = purse((await fund()).note), m = await client.model(MODEL);
  const a = await ask(p, 'hello'), b = await ask(p, 'hello again');
  expect(a.receipt.signedBy).toBe('test');
  expect(BigInt(a.receipt.cost)).toBe(costOf(m.price, a.receipt.usage));
  expect(p.n.bal).toBe(10n * U - BigInt(a.receipt.cost) - BigInt(b.receipt.cost));
  expect(p.n.index).toBe(2);
}, 60_000);

test('answers stop for the day at the spending limit, before anything is charged', async () => {
  const model = await client.model(MODEL), cap = BigInt(model.cap), p = purse((await fund()).note);
  await ask(p, 'counts towards the limit');
  const spent = gw.store.spentToday(), app = (aiPerDay: bigint) => createApp({ store: gw.store, chain: gw.vault, provider, signer: new NoteSigner(secret), artifacts: nodeArtifacts, models: [model], info: gw.info, log: () => {}, aiPerDay });
  expect(spent).toBeGreaterThan(0n);
  const spend = wireSpend((await proveSpend(prover, await client.key(), p.n, cap)).request);
  const go = (limit: bigint) => app(limit).request('/v1/call', { method: 'POST', body: JSON.stringify({ spend, headers: {}, body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: 'x' }] }) }) });
  const no = await go(spent + cap - 1n);
  expect([no.status, (await no.json() as any).error]).toEqual([503, expect.stringContaining('not charged')]);
  expect((await client.sync(p.n)).state).toBe('ready');
  expect((await go(spent + cap)).status).toBe(200);
}, 60_000);

test('two questions at once are paid one after the other', async () => {
  const p = purse((await fund()).note);
  await Promise.all([ask(p, 'one'), ask(p, 'two'), ask(p, 'three')]);
  expect(p.n.index).toBe(3);
}, 60_000);

test('a failed model costs nothing', async () => {
  const p = purse((await fund()).note);
  const e = await ask(p, '/fail').catch((x) => x);
  expect(e).toBeInstanceOf(CallFailed);
  expect([p.n.bal, p.n.index, e.charged]).toEqual([10n * U, 1, 0n]);
  await ask(p, 'still works');
}, 60_000);

test('an answer that costs more than was held is charged but not delivered', async () => {
  const p = purse((await fund()).note), cap = BigInt((await client.model(MODEL)).cap);
  const e = await ask(p, '/huge').catch((x) => x);
  expect([e.charged, p.n.bal]).toEqual([cap, 10n * U - cap]);
  await expect(ask(p, 'x'.repeat(MAX_BODY))).rejects.toThrow('too long');
}, 60_000);

test('the same balance cannot pay twice, even at the same moment', async () => {
  const { note } = await fund(), cap = BigInt((await client.model(MODEL)).cap);
  const q = wireSpend((await proveSpend(prover, await client.key(), note, cap)).request);
  const body = (t: string) => JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: t }] });
  const other = { ...wireSpend((await proveSpend(prover, await client.key(), { ...note }, cap)).request), note: { x: '1', y: '2' } };
  const go = (spend: object, t: string) => realFetch(`${URL_}/v1/call`, { method: 'POST', body: JSON.stringify({ spend, headers: {}, body: body(t) }) });
  const r = await Promise.all([go(q, 'a'), go(q, 'b'), go(q, 'c')]);
  expect(r.filter((x) => x.ok).length).toBeGreaterThan(0);
  expect(r.every((x) => [200, 409, 425].includes(x.status))).toBe(true);
  const paid = await Promise.all(r.filter((x) => x.ok).map((x) => x.text()));
  expect(new Set(paid).size).toBe(1);
  expect(await (await go(q, 'a')).text()).toBe(paid[0]); // a retry gets the same answer, not a second charge
  expect((await go(other, 'a')).status).toBe(409);
}, 60_000);

test('rejects bad requests before running a model', async () => {
  const { note } = await fund(), key = await client.key(), cap = BigInt((await client.model(MODEL)).cap);
  const q = wireSpend((await proveSpend(prover, key, note, cap)).request), low = wireSpend((await proveSpend(prover, key, note, 1n)).request);
  const go = async (b: object) => (await realFetch(`${URL_}/v1/call`, { method: 'POST', body: JSON.stringify(b) })).status;
  const body = JSON.stringify({ model: MODEL, messages: [] });
  expect(await go({ spend: low, headers: {}, body })).toBe(400);
  expect(await go({ spend: { ...low, cmax: cap.toString() }, headers: {}, body })).toBe(400);
  expect(await go({ spend: q, headers: {}, body: JSON.stringify({ model: 'x' }) })).toBe(400);
  expect(await go({ spend: q, headers: {}, body: '{' })).toBe(400);
  expect(await go({})).toBe(400);
  expect((await realFetch(`${URL_}/v1/call`, { method: 'POST', body: 'x' })).status).toBe(400);
  expect((await realFetch(`${URL_}/ai/v1/chat/completions`)).status).toBe(404);
  expect((await client.sync(note)).state).toBe('ready');
}, 60_000);

test('a wallet that lost the answer finds its balance again', async () => {
  const f = await fund(), p = purse(f.note);
  await ask(p, 'one'); await ask(p, 'two');
  const s = await client.sync(f.note);
  expect(commitment(s.note)).toEqual(commitment(p.n));
  expect([s.note.bal, s.calls]).toEqual([p.n.bal, 2]);
}, 60_000);

test('an Allowance spends, and the Purse sees the total but not the questions', async () => {
  const f = await fund(), s = await client.split(f.note, 3n * U), p = purse(s.child);
  const a = await ask(p, 'from the team');
  const seen = await client.sync(s.child);
  expect([seen.spent, seen.calls, s.rest.bal]).toEqual([BigInt(a.receipt.cost), 1, 7n * U]);
  await expect(ai.ask(purse(f.note), MODEL, [{ role: 'user', content: 'x' }])).rejects.toThrow('already used');
}, 60_000);

test('the gateway cancels a dishonest exit by itself and leaves an honest one alone', async () => {
  const f = await fund(), p = purse(f.note);
  await ask(p, 'hello');
  const bad = await exit(f.note, f.owner);
  expect(await until(async () => !(await isOpen(bad)))).toBe(true);
  expect(await until(async () => logs.some((l) => l.startsWith('Cancelled a dishonest exit')))).toBe(true); // logged just after the receipt
  const good = await exit(p.n, f.owner);
  await new Promise((r) => setTimeout(r, 1000));
  expect(await isOpen(good)).toBe(true);
  await expect(ask(p, 'spend while leaving')).rejects.toThrow('cashed out');
}, 60_000);

test('an RPC server that is behind, or a scan already running, never hides a deposit', async () => {
  const f = await fund();
  let behind = true, slow = false;
  const pub = new Proxy(chain.pub, { get: (t: any, k) => k === 'getLogs' ? async (a: any) => (behind ? [] : t.getLogs(a))
    : k === 'getBlockNumber' ? async (a: any) => { const n = await t.getBlockNumber(a); if (slow) await new Promise((r) => setTimeout(r, 1500)); return n; } : t[k] });
  const watch = new VaultChain(pub, chain.wallet(0) as any, vault, new Store(':memory:'), 0n, () => {});
  await watch.scan(); // the server answers "no events" for blocks it has not seen
  expect(await watch.depositNote(f.note.did)).toBeUndefined();
  behind = false;
  expect(await watch.depositNote(f.note.did)).toBeDefined();
  slow = true;
  const running = watch.scan(); // has already picked its last block when the next deposit lands
  await new Promise((r) => setTimeout(r, 300));
  const g = await fund();
  expect(await watch.depositNote(g.note.did)).toBeDefined();
  await running;
}, 60_000);

test('a call cut off by a crash is refunded in full', async () => {
  const f = await fund(), key = await client.key(), cap = BigInt((await client.model(MODEL)).cap);
  const { request } = await proveSpend(prover, key, f.note, cap);
  gw.store.claim(nullifier(f.note).toString(), 'spend', wireSpend(request));
  expect((await client.sync(f.note)).state).toBe('pending');
  settleInterrupted(gw.store, new NoteSigner(secret), key.domain);
  expect((await client.sync(f.note)).note.bal).toBe(10n * U);
}, 60_000);

test('starts with real models and a web app, and collects their hardware records', async () => {
  const asked: string[] = [], dir = mkdtempSync(join(tmpdir(), 'outis-web-')); writeFileSync(join(dir, 'config.json'), '{}');
  const near = { ...provider, kind: 'near' as const, evidence: async (path: string, query: string) => { asked.push(`${path}?${query}`); return { status: 200, contentType: 'application/json', body: '{}' }; } };
  const g = await startGateway({ port: 18789, database: ':memory:', rpcUrl: 'http://127.0.0.1:18546', chainId: 31337, vault, funder: null, fromBlock: 0n, operatorKey: OP_KEY, noteSigningKey: secret, provider: near, scanMs: 1000, zcash: null, web: dir, exitsFile: join(dir, 'none.json'), log: () => {} });
  try {
    expect((await (await realFetch('http://127.0.0.1:18789/config.json')).json() as any).provider).toBe('near');
    expect(await until(async () => asked.some((x) => x.startsWith('/attestation/report?') && !x.includes('packed')))).toBe(true);
  } finally { g.stop(); rmSync(dir, { recursive: true }); }
}, 30_000);

test('live prices: every offered NEAR model runs in attested hardware', async () => {
  const models = await nearProvider('unused', ['z-ai/glm-5.3-flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1214'], 1000).models();
  console.log(models.map((m) => `${m.id} cap $${Number(m.cap) / 1e6}`).join('\n'));
  expect(models.every((m) => m.price.input > 0 && BigInt(m.cap) > 0n)).toBe(true);
}, 30_000);

// ── Credit. Google's and Stripe's servers are stand-ins; the token checks are real. ──
const credit = (bal: bigint): Note => ({ seed: newSeed(), did: CREDIT_DID, index: 0, bal });
const W1 = newSeed(), W2 = newSeed();
const signIn = async (n: Note, sub: string, o = {}, writer = W1) => idToken(sub, googleNonce(wirePoint(commitment(n)), sha256Hex(writer)), o);
const claim = (n: Note, token?: string, writer = W1) => client.freeCredit(n, token, writer);

test('a Google account gets one free credit, which buys answers but cannot be withdrawn', async () => {
  const n = credit(U / 4n), token = await signIn(n, 'alice'), got = await claim(n, token);
  const p = purse(got.note!);
  await ask(p, 'hello');
  expect(p.n.bal).toBeLessThan(U / 4n);
  expect((await claim(n, token)).note!.bal).toBe(U / 4n); // a lost answer can be fetched again; the note is already spent
  expect((await client.sync((await claim(n, token)).note!)).note.bal).toBe(p.n.bal);
  const second = credit(U / 4n);
  expect((await claim(second, await signIn(second, 'alice'))).note).toBeNull();
  await expect(exit(p.n, 1n)).rejects.toThrow();
  const rows = JSON.stringify(gw.store.db.prepare('SELECT * FROM credit_accounts').all());
  expect(rows).not.toContain('alice');
}, 60_000);

test('sign-ins that Google did not make for this note are refused', async () => {
  const n = credit(U / 4n), other = await generateKeyPair('RS256');
  const bad = [undefined, 'x', await signIn(credit(U / 4n), 'bob'), await signIn(n, 'bob', { aud: 'someone-else' }), await signIn(n, 'bob', { iss: 'https://evil.test' }), await signIn(n, 'bob', { exp: '-1m' }), await signIn(n, 'bob', { key: other.privateKey }), await signIn(n, 'bob', {}, W2)];
  for (const t of bad) await expect(claim(n, t)).rejects.toMatchObject({ status: 401 });
  const rich = credit(100n * U);
  await expect(claim(rich, await signIn(rich, 'bob'))).rejects.toThrow('not the free credit');
  expect((await claim(n, await signIn(n, 'bob'))).note).not.toBeNull(); // the account was not used up by the failed tries
}, 60_000);

test('free credit has a daily limit, even when many ask at once', async () => {
  const r = await Promise.allSettled(Array.from({ length: 6 }, async (_, i) => { const n = credit(U / 4n); return claim(n, await signIn(n, `crowd${i}`)); }));
  const given = (gw.store.db.prepare('SELECT count(*) n FROM credit_accounts WHERE note IS NOT NULL').get() as any).n;
  expect(given).toBe(5);
  const none = r.flatMap((x) => (x.status === 'fulfilled' && !x.value.note ? [x.value] : []));
  expect(none.length).toBeGreaterThan(0);
  expect(none.every((x) => x.full)).toBe(true); // signed in all the same, so their balance can still be saved
}, 60_000);

test('a signed-in browser saves backups by itself, and another device gets them', async () => {
  const signInOn = async (writer: string, sub: string) => { const n = credit(U / 4n); return claim(n, await signIn(n, sub, {}, writer), writer); };
  const save = (writer: string, backup: string, base: string | null, replace = false) => client.saveBackup({ writer, backup, base, replace });
  await expect(save(newSeed(), 'v1.a.b.c', null)).rejects.toMatchObject({ status: 401 });
  const a = newSeed(), b = newSeed(), c = newSeed();
  await signInOn(a, 'alice');
  expect(await save(a, 'one', null)).toEqual({ saved: true, current: 'one' });
  expect((await save(a, 'one', null)).saved).toBe(true); // a lost answer, sent again
  expect(await signInOn(b, 'alice')).toEqual({ note: null, full: false, backup: 'one' });
  expect((await save(b, 'two', sha256Hex('one'))).saved).toBe(true);
  expect(await save(a, 'three', sha256Hex('one'))).toEqual({ saved: false, current: 'two' }); // it has not seen the other device's money yet
  expect((await save(a, 'three', sha256Hex('two'))).saved).toBe(true);
  expect((await save(b, 'fresh', null, true)).saved).toBe(true);
  // Someone else's sign-in reaches only their own backup, also when today's credit has run out.
  expect(await signInOn(c, 'zoe')).toEqual({ note: null, full: true, backup: null });
  await save(c, 'late', null);
  expect((await signInOn(newSeed(), 'zoe')).backup).toBe('late');
  expect((await signInOn(newSeed(), 'alice')).backup).toBe('fresh');
  expect(JSON.stringify(gw.store.db.prepare('SELECT * FROM backup_writers').all())).not.toContain(a);
}, 60_000);

test('a card payment becomes credit once, and only after Stripe says it is paid', async () => {
  const n = credit(10n * U), o = await client.orderCard(n), s = sessions.get('cs_1');
  expect([o.state, o.signature, o.url]).toEqual(['open', null, 'https://checkout.stripe.test/cs_1']);
  expect([s.form['line_items[0][price_data][unit_amount]'], s.form['line_items[0][price_data][currency]'], s.form.mode]).toEqual(['1000', 'usd', 'payment']);
  expect((await client.orderCard(n)).id).toBe(o.id); // asking twice is one order
  expect(sessions.size).toBe(1);
  s.status = 'complete'; // finished, but the money is still on its way
  expect((await client.cardOrder(o.id, n)).note).toBeNull();
  s.payment_status = 'paid';
  const paid = await client.cardOrder(o.id, n), p = purse(paid.note!);
  await ask(p, 'paid by card');
  expect((await client.sync((await client.cardOrder(o.id, n)).note!)).note.bal).toBe(p.n.bal); // fetching it again gives no new money
  await expect(client.orderCard(credit(11n * U))).rejects.toThrow('listed amounts');
  const late = await client.orderCard(credit(25n * U));
  sessions.get('cs_2').status = 'expired';
  expect((await client.cardOrder(late.id, credit(25n * U))).state).toBe('expired');
}, 60_000);

// ── Shielded ZEC. Only the Zcash wallet is a stand-in; the deposits are real. ──
async function orderZec(amount = 10n * U, salt = 1n) {
  const seed = newSeed(), oh = ownerHash(seed, salt), gasTo = `0x${newSeed().slice(0, 40)}` as Address;
  const did = await chain.pub.readContract({ address: vault, abi: vaultAbi, functionName: 'depositId', args: [chain.wallet(0).account.address, oh, salt] });
  const first: Note = { seed, did, index: 0, bal: amount }, { proof, note } = await proveIssue(prover, first);
  const q = { amount: String(amount), ownerHash: String(oh), salt: String(salt), note: wirePoint(note), proof, gasTo };
  return { q, first, gasTo, owner: ownerSecret(seed, salt), order: await client.orderZec(q) };
}
const deposited = (id: string) => until(async () => (await client.zecOrder(id)).state === 'deposited');
const settleDown = () => new Promise((r) => setTimeout(r, 900)); // several polls

test('a ZEC payment becomes a Purse that only its owner can spend and withdraw', async () => {
  const z = await orderZec();
  expect([z.order.state, z.order.zat]).toEqual(['waiting', '20200000']); // $10 at $50, plus 1%
  expect(await client.orderZec(z.q)).toEqual(z.order); // asking twice is one order
  const p = pay([z.order.memo], 20_200_000n, { confirmations: 0 });
  await settleDown();
  expect(await client.zecOrder(z.order.id)).toMatchObject({ state: 'waiting', received: '20200000' }); // seen, not confirmed
  p.confirmations = 2;
  expect(await deposited(z.order.id)).toBe(true);
  expect(await chain.pub.getBalance({ address: z.gasTo })).toBeGreaterThan(0n);
  const purse1 = purse(await client.claim(z.first));
  expect((await ask(purse1, 'paid with zec')).text.length).toBeGreaterThan(0);
  expect(await isOpen(await exit(purse1.n, z.owner))).toBe(true);
}, 60_000);

test('ZEC payments that are short, shared between orders or unknown are not credited', async () => {
  const a = await orderZec(), b = await orderZec();
  pay([a.order.memo], 10_000_000n); // half
  pay([a.order.memo, b.order.memo], 90_000_000n); // one transaction naming two orders
  pay(['outis:' + 'f'.repeat(32)], 90_000_000n); pay(['hello'], 90_000_000n);
  await settleDown();
  expect((await client.zecOrder(a.order.id)).state).toBe('waiting');
  expect((await client.zecOrder(b.order.id)).state).toBe('waiting');
  expect(logs.some((l) => l.includes('names several orders'))).toBe(true);
  pay([a.order.memo], 10_200_000n); // the rest
  expect(await deposited(a.order.id)).toBe(true);
}, 60_000);

test('a late ZEC payment counts at the new price and can be topped up', async () => {
  const z = await orderZec(), late = Date.now() / 1000 + 9_000;
  zecPrice = 40_000_000n; // ZEC fell, so the old amount is no longer enough
  gw.store.db.prepare('UPDATE zec_orders SET expires=1 WHERE id=?').run(z.order.id);
  gw.zec!.forgetPrice();
  pay([z.order.memo], 20_200_000n, { time: late });
  expect(await until(async () => (await client.zecOrder(z.order.id)).zat === '25250000')).toBe(true);
  expect((await client.zecOrder(z.order.id)).state).toBe('waiting');
  pay([z.order.memo], 5_050_000n, { time: late });
  expect(await deposited(z.order.id)).toBe(true);
}, 60_000);

test('ZEC orders need a valid proof and money to back them', async () => {
  const z = await orderZec();
  await expect(client.orderZec({ ...z.q, salt: '2' })).rejects.toThrow('proof is not valid');
  await expect(client.orderZec({ ...z.q, amount: '11000000' })).rejects.toThrow('already exists');
  await expect(orderZec(500n * U)).rejects.toThrow('full right now');
}, 60_000);

test('ZEC orders pause while the Zcash chain cannot be read, and nothing already paid is lost', async () => {
  const z = await orderZec();
  zecDown = true;
  pay([z.order.memo], BigInt(z.order.zat));
  await settleDown();
  expect((await client.zecOrder(z.order.id)).state).toBe('waiting');
  await expect(orderZec()).rejects.toThrow('cannot read the Zcash chain');
  zecDown = false;
  expect(await deposited(z.order.id)).toBe(true);
  expect((await orderZec()).order.state).toBe('waiting');
}, 60_000);

test('practice BNB goes once to each address, a few times a day, and never in large amounts', async () => {
  const to = (n: number) => `0x${n.toString(16).padStart(40, 'a')}` as Address, value = 2n * 10n ** 15n, has = (a: Address) => chain.pub.getBalance({ address: a });
  await expect(client.practiceBnb(to(1), 10n ** 18n)).rejects.toThrow('about a dollar');
  await expect(client.practiceBnb('0x12', value)).rejects.toThrow('not a BNB Chain address');
  await Promise.all([client.practiceBnb(to(1), value), client.practiceBnb(to(1), value)]);
  expect(await has(to(1))).toBe(value);
  // The RPC server refuses one good transaction.
  const wallet = gw.vault.wallet as { sendTransaction: unknown }, real = wallet.sendTransaction; let refused = 0; gw.vault.retryMs = 50;
  wallet.sendTransaction = (...a: unknown[]) => { if (!refused++) throw new Error('Transaction creation failed.'); return (real as (...x: unknown[]) => unknown)(...a); };
  await client.practiceBnb(to(2), value);
  wallet.sendTransaction = real;
  expect([refused, await has(to(2))]).toEqual([2, value]);
  await expect(client.practiceBnb(to(3), value)).rejects.toThrow('all been given out');
  expect(await has(to(3))).toBe(0n);
}, 30_000);

test('says which address a request came from', async () => {
  const seen = async (h: Record<string, string> = {}) => (await (await realFetch(`${URL_}/v1/seen`, { headers: h })).json()).address;
  expect(await seen()).toContain('127.0.0.1');
  expect(await seen({ 'fly-client-ip': '203.0.113.7' })).toBe('203.0.113.7');
});

test('notices a failed sync even though the Zcash wallet exits normally', () => {
  expect(syncError('Launching sync task...\nerror: Sync error.\ncaused by: server error\ncaused by: invalid consensus branch id 0x42e13092\nZingo CLI quit successfully.\n')).toContain('invalid consensus branch id');
  expect(syncError('Launching sync task...\nZingo CLI quit successfully.\n')).toBeUndefined();
});

test('a stalled view-only wallet is rebuilt, and one that can spend is left alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'outis-zec-')), bin = join(dir, 'wallet.sh');
  // Stalls whenever a wallet file is there, like the real one after an interrupted run.
  writeFileSync(bin, `#!/bin/bash\nwhile [ "$1" != --data-dir ]; do shift; done\n[ -e "$2/zingo-wallet.dat" ] && exec sleep 20\necho '{'; echo '"height": 7'; echo '}'\n`, { mode: 0o755 });
  for (const key of ['uviewtest1', undefined]) {
    const d = join(dir, key ?? 'spending'), file = join(d, 'zingo-wallet.dat'), w = new ZingoWallet(bin, d, 'test', 'https://x', key, 1);
    w.patience = { first: 5_000, later: 300 };
    mkdirSync(d); writeFileSync(file, 'half');
    await expect(w.command(['height'], true)).rejects.toThrow('stalled');
    expect(existsSync(file)).toBe(!key);
    if (key) expect(await w.command(['height'], true)).toEqual({ height: 7 });
  }
  rmSync(dir, { recursive: true });
}, 20_000);

test('finds the answer in the Zcash wallet output', () => {
  expect(jsonIn('Launching sync...\n[info] ready\n{\n  "height": 5\n}\nbye\n')).toEqual({ height: 5 });
  expect(jsonIn('[\n  { "encoded_address": "u1" }\n]\n')[0].encoded_address).toBe('u1');
  expect(() => jsonIn('Error: no server')).toThrow('no server');
});
