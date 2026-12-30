// Takes shielded ZEC and makes the matching deposit on BNB Chain.
// This server only holds a viewing key: it can see that an order was paid, but cannot spend the ZEC.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type Address, isAddress } from 'viem';
import { big, checkProof, parseProof, point, toSolidity, wirePoint, type Artifacts, type WireProof, type ZecOrder, type ZecOrderRequest } from '@outis/core';
import type { VaultChain } from './chain.ts';
import type { Store } from './db.ts';
import { Refused } from './refused.ts';

export interface Payment { txid: string; zat: bigint; memos: string[]; confirmations: number; time: number }
export interface ZecWallet { address(): Promise<string>; payments(): Promise<Payment[]> }

const run = promisify(execFile);
/** The JSON a command printed, skipping the progress lines before it. */
export function jsonIn(out: string): any {
  for (let i = out.search(/^[[{]/m); i >= 0 && i < out.length;) {
    const end = out.slice(i).search(/^[\]}]\s*$/m);
    if (end < 0) break;
    try { return JSON.parse(out.slice(i, i + end + 1)); } catch { const next = out.slice(i + 1).search(/^[[{]/m); if (next < 0) break; i += next + 1; }
  }
  throw new Error(`The Zcash wallet gave no usable answer: ${out.trim().slice(-200)}`);
}
/** The wallet exits normally and shows old numbers when it could not read the chain, so its error lines decide. */
export function syncError(err: string): string | undefined {
  const lines = err.split('\n'), at = lines.findIndex((l) => l.startsWith('error:'));
  return at < 0 ? undefined : [lines[at]!, ...lines.slice(at + 1).filter((l) => l.startsWith('caused by:'))].join(' ').slice(0, 300);
}
/** Zingo's command line wallet, opened with a viewing key. */
export class ZingoWallet implements ZecWallet {
  /** How long one run may take, in milliseconds. A first run reads every block since the birthday. */
  patience = { first: 600_000, later: 180_000 };
  constructor(readonly bin: string, readonly dir: string, readonly network: 'main' | 'test', readonly server: string, readonly viewingKey?: string, readonly birthday?: number) {}
  /** An interrupted first run leaves a folder without a wallet in it. */
  get exists() { return existsSync(join(this.dir, 'zingo-wallet.dat')); }
  async command(args: string[], sync: boolean): Promise<any> {
    const fresh = !this.exists;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const { stdout, stderr } = await run(this.bin, ['--chain', `${this.network}net`, '--data-dir', this.dir, ...(sync ? ['--server', this.server, '--waitsync'] : ['--offline']),
      ...(fresh && this.viewingKey ? ['--viewkey', this.viewingKey, '--birthday', String(this.birthday ?? 1)] : []), ...args], { timeout: fresh ? this.patience.first : this.patience.later, maxBuffer: 64 << 20 }).catch((e) => {
      if (!e.killed) throw e;
      // A run that stalls can leave a file that stalls every later run. A view-only wallet holds nothing but what the chain
      // and the key can rebuild, so start it over. A wallet that can spend is never touched.
      if (this.viewingKey) rmSync(join(this.dir, 'zingo-wallet.dat'), { force: true });
      throw new Error(`The Zcash wallet stalled.${this.viewingKey ? ' Rebuilding it from its viewing key.' : ''}`);
    });
    const failed = sync ? syncError(stderr) : undefined;
    if (failed) throw new Error(`The Zcash wallet could not read the chain: ${failed}`);
    return jsonIn(stdout);
  }
  async address(): Promise<string> {
    const a = (await this.command(['addresses'], false))[0]?.encoded_address;
    if (typeof a !== 'string') throw new Error('The Zcash wallet has no address.');
    return a;
  }
  async payments(): Promise<Payment[]> {
    const { value_transfers } = await this.command(['messages'], true), { height } = await this.command(['height'], false);
    return value_transfers.filter((t: any) => t.kind === 'received' && t.status !== 'failed').map((t: any) => ({
      txid: t.txid, zat: BigInt(t.value), memos: t.memos.filter(Boolean), time: t.datetime, confirmations: t.status === 'confirmed' ? height - t.blockheight + 1 : 0,
    }));
  }
}

const EXCHANGES: [string, (r: any) => unknown][] = [
  ['https://api.gemini.com/v1/pubticker/zecusd', (r) => r.last],
  ['https://api.bitfinex.com/v1/pubticker/zecusd', (r) => r.last_price],
  ['https://data-api.binance.vision/api/v3/ticker/price?symbol=ZECUSDT', (r) => r.price],
  ['https://api.gateio.ws/api/v4/spot/tickers?currency_pair=ZEC_USDT', (r) => r[0].last],
  ['https://api.coinbase.com/v2/prices/ZEC-USD/spot', (r) => r.data.amount],
];
/** Micro-dollars per ZEC: the middle of at least three exchanges that agree, so one bad quote cannot move money. */
export async function marketPrice(): Promise<bigint> {
  const all = await Promise.allSettled(EXCHANGES.map(async ([url, pick]) => Number(pick(await (await fetch(url, { signal: AbortSignal.timeout(10_000) })).json()))));
  const p = all.flatMap((r) => (r.status === 'fulfilled' && r.value > 0 ? [r.value] : [])).sort((x, y) => x - y), mid = p[p.length >> 1]!;
  if (p.length < 3 || p.filter((x) => Math.abs(x / mid - 1) < 0.02).length < 3) throw new Refused(503, 'There is no reliable ZEC price right now. Try again in a few minutes.');
  return BigInt(Math.round(mid * 1e6));
}

const ZAT = 100_000_000n, QUOTE = 3600, GRACE = 900, MAX_OPEN = 1000;
interface Row { id: string; did: string; amount: string; owner_hash: string; salt: string; note: string; proof: string; gas_to: string; zat: string; expires: number; received: string; state: ZecOrder['state']; tx: string | null }

export class ZecDesk {
  #price?: { at: number; value: bigint };
  #busy = false;
  #sees?: boolean; // whether the last look at the Zcash chain worked
  constructor(readonly store: Store, readonly chain: VaultChain, readonly artifacts: Artifacts, readonly wallet: ZecWallet, readonly address: string,
    readonly o: { price: () => Promise<bigint>; confirmations: number; spreadBps: bigint; log: (m: string) => void }) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS zec_orders (id TEXT PRIMARY KEY, did TEXT NOT NULL UNIQUE, amount TEXT NOT NULL, owner_hash TEXT NOT NULL, salt TEXT NOT NULL,
      note TEXT NOT NULL, proof TEXT NOT NULL, gas_to TEXT NOT NULL, zat TEXT NOT NULL, expires INTEGER NOT NULL, received TEXT NOT NULL DEFAULT '0', state TEXT NOT NULL DEFAULT 'waiting', tx TEXT) STRICT`);
  }
  forgetPrice() { this.#price = undefined; }
  async #rate(): Promise<bigint> {
    if (!this.#price || Date.now() - this.#price.at > 60_000) this.#price = { at: Date.now(), value: await this.o.price() };
    return this.#price.value;
  }
  async #quote(amount: bigint) { const p = await this.#rate(); return (amount * ZAT * (10_000n + this.o.spreadBps) + p * 10_000n - 1n) / (p * 10_000n); }
  #row(where: string, v: string) { return this.store.db.prepare(`SELECT * FROM zec_orders WHERE ${where}=?`).get(v) as unknown as Row | undefined; }
  #view = (r: Row): ZecOrder => ({ id: r.id, address: this.address, memo: `outis:${r.id}`, zat: r.zat, received: r.received, expires: r.expires, state: r.state, tx: r.tx });

  async order(q: ZecOrderRequest): Promise<ZecOrder> {
    let amount: bigint, ownerHash: bigint, salt: bigint, note: ReturnType<typeof point>, proof: WireProof;
    try { amount = big(q?.amount, 'amount'); ownerHash = big(q.ownerHash, 'ownerHash'); salt = big(q.salt, 'salt'); note = point(q.note); proof = parseProof(q.proof); if (!isAddress(q.gasTo)) throw new Error('gasTo must be an address.'); }
    catch (e) { throw new Refused(400, (e as Error).message); }
    const [min, max, cap, held, token, scale] = await Promise.all(['minDeposit', 'maxDeposit', 'maxTotal', 'totalHeld', 'token', 'scale'].map((f) => this.chain.read(f)));
    if (amount < min || amount > max) throw new Refused(400, 'That amount is outside the limits.');
    if (this.#sees === false) throw new Refused(503, 'ZEC payments are paused because the gateway cannot read the Zcash chain. Use BNB, or try again later.');
    const operator = this.chain.wallet.account.address, did: bigint = await this.chain.read('depositId', [operator, ownerHash, salt]);
    const old = this.#row('did', String(did)), now = Math.floor(Date.now() / 1000);
    if (old) {
      if (old.note !== JSON.stringify(wirePoint(note)) || old.amount !== String(amount)) throw new Refused(409, 'That order already exists.');
      if (old.state === 'waiting' && old.expires < now && old.received === '0') // nothing paid yet: same order, fresh price
        this.store.db.prepare('UPDATE zec_orders SET zat=?, expires=? WHERE id=?').run(String(await this.#quote(amount)), now + QUOTE, old.id);
      return this.#view(this.#row('id', old.id)!);
    }
    if (!(await checkProof(this.artifacts, 'issue', [amount, did, note.x, note.y], proof))) throw new Refused(400, 'The deposit proof is not valid.');
    if ((this.store.db.prepare("SELECT count(*) n FROM zec_orders WHERE state='waiting' AND expires>?").get(now) as any).n >= MAX_OPEN) throw new Refused(503, 'Too many open ZEC orders. Try again later.');
    if (held + amount > cap || (await this.chain.balanceOf(token)) < amount * scale) throw new Refused(503, 'ZEC funding is full right now. Use BNB, or try again later.');
    const id = randomBytes(16).toString('hex');
    this.store.db.prepare('INSERT INTO zec_orders (id, did, amount, owner_hash, salt, note, proof, gas_to, zat, expires) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, String(did), String(amount), String(ownerHash), String(salt), JSON.stringify(wirePoint(note)), JSON.stringify(proof), q.gasTo, String(await this.#quote(amount)), now + QUOTE);
    return this.#view(this.#row('id', id)!);
  }
  status(id: string): ZecOrder {
    const r = this.#row('id', id);
    if (!r) throw new Refused(404, 'No such order.');
    return this.#view(r);
  }

  /** Reads new payments, then makes the deposits that are due. Safe to repeat after a crash at any point. */
  async poll() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const open = this.store.db.prepare("SELECT * FROM zec_orders WHERE state='waiting'").all() as unknown as Row[];
      if (open.length || !this.#sees) {
        const byOrder = new Map<string, Payment[]>();
        const payments = await this.wallet.payments().catch((e) => { this.#sees = false; throw e; });
        this.#sees = true;
        for (const p of payments) {
          // The wallet reports one total per transaction. If its memos name two orders, the total belongs to neither.
          const ids = new Set(p.memos.flatMap((m) => m.match(/outis:([0-9a-f]{32})/g) ?? []));
          if (ids.size > 1) { this.o.log(`ZEC payment ${p.txid} names several orders and needs a person to look at it.`); continue; }
          for (const x of ids) byOrder.set(x.slice(6), [...(byOrder.get(x.slice(6)) ?? []), p]);
        }
        for (const r of open) await this.#check(r, byOrder.get(r.id) ?? []);
      }
      for (const r of this.store.db.prepare("SELECT * FROM zec_orders WHERE state='paid'").all() as unknown as Row[]) await this.#credit(r);
    } finally { this.#busy = false; }
  }
  async #check(r: Row, ps: Payment[]) {
    if (!ps.length) return;
    const sum = (x: Payment[]) => x.reduce((t, p) => t + p.zat, 0n), sure = ps.filter((p) => p.confirmations >= this.o.confirmations);
    this.store.db.prepare('UPDATE zec_orders SET received=? WHERE id=?').run(String(sum(ps)), r.id);
    const onTime = sum(sure.filter((p) => p.time <= r.expires + GRACE)) >= BigInt(r.zat);
    // Late or short payments count at today's price, so topping up always completes the order.
    if (onTime || (sure.length > 0 && sum(sure) >= (await this.#quote(BigInt(r.amount))))) this.store.db.prepare("UPDATE zec_orders SET state='paid' WHERE id=?").run(r.id);
    else if (sure.length === ps.length && Date.now() / 1000 > r.expires + GRACE) this.store.db.prepare('UPDATE zec_orders SET zat=? WHERE id=?').run(String(await this.#quote(BigInt(r.amount))), r.id);
  }
  async #credit(r: Row) {
    let tx: string | null = null;
    if ((await this.chain.read('deposits', [BigInt(r.did)]))[2] === 0n) {
      const note = JSON.parse(r.note), amount = BigInt(r.amount), [token, scale] = await Promise.all([this.chain.read('token'), this.chain.read('scale')]);
      await this.chain.approve(token, amount * scale);
      tx = await this.chain.send('deposit', [amount, BigInt(r.owner_hash), BigInt(r.salt), BigInt(note.x), BigInt(note.y), toSolidity(JSON.parse(r.proof))]);
      this.store.db.prepare('UPDATE zec_orders SET tx=? WHERE id=?').run(tx, r.id);
      this.o.log(`Deposited a ZEC order: ${tx}`);
    }
    await this.chain.giveGas(r.gas_to as Address); // someone who paid in ZEC has no BNB, and walking away needs a little
    this.store.db.prepare("UPDATE zec_orders SET state='deposited' WHERE id=?").run(r.id);
  }
  start(everyMs: number) {
    const loop = () => this.poll().catch((e) => this.o.log(`ZEC check failed: ${e.shortMessage ?? e.message}`));
    const t = setInterval(loop, everyMs); void loop();
    return () => clearInterval(t);
  }
}
