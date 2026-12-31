// Credit: ways to start in seconds, without BNB. A free credit for a Google account, and card payments through Stripe.
// Credit has no deposit behind it. It is signed like any other balance, so spending it cannot be linked back to the account
// or the card, but it cannot be withdrawn from the contract.
import { createHmac } from 'node:crypto';
import { jwtVerify, type JWTVerifyGetKey } from 'jose';
import { big, checkProof, CREDIT_DID, googleNonce, parseProof, point, sha256Hex, wirePoint, type Artifacts, type BackupRequest, type BackupResult, type CardOrder, type CreditInfo, type CreditRequest, type FreeCredit, type Point, type WireSignature } from '@outis/core';
import { Store } from './db.ts';
import { Refused } from './refused.ts';

const U = 1_000_000n, CARD_AMOUNTS = [10n * U, 25n * U, 100n * U], SESSION = 45 * 60, MAX_BACKUP = 200_000;

export interface GoogleSettings { clientId: string; /** Google's public keys. */ keys: JWTVerifyGetKey }
export interface CreditSettings {
  /** The size of the free credit in micro-dollars. Zero turns it off. */
  free: bigint; freePerDay: number;
  /** Gives free credit without a sign-in. Test network only. */
  open: boolean;
  google: GoogleSettings | null; stripe: Stripe | null;
  /** Keeps Google account ids out of the database. */
  secret: string; log: (m: string) => void;
}

export interface Session { id: string; url: string | null; state: 'open' | 'paid' | 'expired' }
export interface Stripe { mode: 'live' | 'test'; create(order: string, amount: bigint, expires: number): Promise<Session>; read(session: string): Promise<Session> }
/** Stripe Checkout, by plain HTTP. The card is entered on Stripe's page, so neither the gateway nor the wallet ever sees it. */
export function stripe(key: string, home: string, base = 'https://api.stripe.com'): Stripe {
  const call = async (path: string, form?: Record<string, string>, idempotent?: string): Promise<Session> => {
    const r = await fetch(`${base}/v1/checkout/sessions${path}`, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${key}`, ...(idempotent ? { 'idempotency-key': idempotent } : {}) } });
    const s = await r.json() as any;
    if (!r.ok) throw new Error(`Stripe answered ${r.status}: ${s?.error?.message ?? 'no reason given'}`);
    return { id: s.id, url: s.url, state: s.status === 'complete' && s.payment_status === 'paid' ? 'paid' : s.status === 'expired' ? 'expired' : 'open' };
  };
  return {
    mode: /^(sk|rk)_live_/.test(key) ? 'live' : 'test',
    create: (order, amount, expires) => call('', {
      mode: 'payment', 'payment_method_types[0]': 'card', client_reference_id: order, expires_at: String(expires), success_url: `${home}/#paid`, cancel_url: `${home}/#unpaid`,
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': String(amount / 10_000n), 'line_items[0][price_data][product_data][name]': 'Outis credit',
    }, order),
    read: (session) => call(`/${encodeURIComponent(session)}`),
  };
}

interface CardRow { id: string; amount: string; note: string; session: string; url: string; expires: number; state: CardOrder['state'] }
export class CreditDesk {
  constructor(private readonly store: Store, private readonly artifacts: Artifacts, private readonly sign: (p: Point) => WireSignature, private readonly o: CreditSettings) {
    // `account` is a keyed hash. `note` is where the free credit went; it cannot be matched with later payments.
    store.db.exec(`CREATE TABLE IF NOT EXISTS credit_accounts (account TEXT PRIMARY KEY, note TEXT, day INTEGER NOT NULL, backup TEXT) STRICT;
      CREATE TABLE IF NOT EXISTS backup_writers (writer TEXT PRIMARY KEY, account TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS card_orders (id TEXT PRIMARY KEY, amount TEXT NOT NULL, note TEXT NOT NULL, session TEXT NOT NULL, url TEXT NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL) STRICT;`);
  }
  get info(): CreditInfo { return { free: String(this.o.free), open: this.o.open && this.o.free > 0n, google: this.o.google?.clientId ?? null, card: this.o.stripe?.mode ?? null }; }

  async #note(q: CreditRequest) {
    let amount: bigint, note: Point, proof;
    try { amount = big(q?.amount, 'amount'); note = point(q.note); proof = parseProof(q.proof); } catch (e) { throw new Refused(400, (e as Error).message); }
    if (!(await checkProof(this.artifacts, 'issue', [amount, CREDIT_DID, note.x, note.y], proof))) throw new Refused(400, 'The credit proof is not valid.');
    return { amount, note, id: JSON.stringify(wirePoint(note)) };
  }
  /** Checks Google's signed answer and returns a keyed hash of the account. */
  async #account(idToken: unknown, nonce: string): Promise<string> {
    if (!this.o.google) throw new Refused(404, 'Google sign-in is not set up here.');
    let sub: string | undefined;
    try {
      const { payload } = await jwtVerify(String(idToken), this.o.google.keys, { algorithms: ['RS256'], issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: this.o.google.clientId, requiredClaims: ['exp', 'sub'] });
      if (payload.nonce === nonce) sub = payload.sub;
    } catch { /* same answer for every kind of bad token */ }
    if (!sub) throw new Refused(401, 'Google did not confirm this sign-in. Try again.');
    return this.#hash(`google:${sub}`);
  }
  #hash(v: string) { return createHmac('sha256', this.o.secret).update(`outis/account/${v}`).digest('hex'); }
  #saved(account: string) { return this.store.db.prepare('SELECT note, backup FROM credit_accounts WHERE account=?').get(account) as { note: string | null; backup: string | null } | undefined; }

  /** One free credit per account. The same request again gets the same credit, so a lost answer costs nothing. */
  async free(q: CreditRequest & { idToken?: string; writer?: string }): Promise<FreeCredit> {
    const n = await this.#note(q);
    if (n.amount !== this.o.free || this.o.free === 0n) throw new Refused(400, 'That is not the free credit on offer.');
    if (!q.idToken && !this.o.open) throw new Refused(401, 'Sign in with Google to get the free credit.');
    const account = q.idToken ? await this.#account(q.idToken, googleNonce(wirePoint(n.note), this.#writer(q.writer))) : this.#hash(`note:${n.id}`);
    // Nothing below waits, so two requests at once cannot both pass the checks.
    const old = this.#saved(account), day = Store.today();
    if (q.idToken) this.store.db.prepare('INSERT OR IGNORE INTO backup_writers VALUES (?,?)').run(q.writer!, account);
    if (old?.note) return { signature: old.note === n.id ? this.sign(n.note) : null, used: old.note !== n.id, backup: old.backup };
    const given = (this.store.db.prepare('SELECT count(*) n FROM credit_accounts WHERE day=? AND note IS NOT NULL').get(day) as { n: number }).n;
    if (given >= this.o.freePerDay && q.idToken) return { signature: null, used: false, full: true, backup: old?.backup ?? null }; // no credit left today, but they are signed in
    if (given >= this.o.freePerDay) throw new Refused(503, 'Today’s free credit has all been given out. Add funds, or come back tomorrow.');
    this.store.db.prepare('INSERT INTO credit_accounts (account, note, day) VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET note=excluded.note, day=excluded.day').run(account, n.id, day);
    return { signature: this.sign(n.note), used: false, backup: old?.backup ?? null };
  }
  #writer(w: unknown): string { if (typeof w !== 'string' || !/^[0-9a-f]{64}$/.test(w)) throw new Refused(400, 'That sign-in is incomplete. Try again.'); return w; }
  /** Replaces a backup, if the caller has seen the one it replaces. Two devices would otherwise wipe out each other's money. */
  async backup(q: BackupRequest): Promise<BackupResult> {
    if (typeof q?.backup !== 'string' || q.backup.length > MAX_BACKUP || typeof q.writer !== 'string') throw new Refused(400, 'That backup is missing or too large.');
    const row = this.store.db.prepare('SELECT account FROM backup_writers WHERE writer=?').get(sha256Hex(q.writer)) as { account: string } | undefined;
    if (!row) throw new Refused(401, 'Sign in with Google again to keep saving your balance.');
    const old = this.#saved(row.account)?.backup ?? null;
    if (old && old !== q.backup && sha256Hex(old) !== q.base && !q.replace) return { saved: false, current: old };
    this.store.db.prepare('INSERT INTO credit_accounts (account, day, backup) VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET backup=excluded.backup').run(row.account, Store.today(), q.backup);
    return { saved: true, current: q.backup };
  }

  #row(id: string) { return this.store.db.prepare('SELECT * FROM card_orders WHERE id=?').get(id) as unknown as CardRow | undefined; }
  #view(r: CardRow): CardOrder { return { id: r.id, url: r.url, expires: r.expires, state: r.state, signature: r.state === 'paid' ? this.sign(point(JSON.parse(r.note))) : null }; }
  /** Opens a payment page for one note. The signature is only useful to whoever holds the note's secrets, so the order id needs no protection. */
  async card(q: CreditRequest): Promise<CardOrder> {
    if (!this.o.stripe) throw new Refused(404, 'Card payments are not set up here.');
    const n = await this.#note(q);
    if (!CARD_AMOUNTS.includes(n.amount)) throw new Refused(400, 'Choose one of the listed amounts.');
    const id = this.#hash(`card:${n.id}`).slice(0, 32), old = this.#row(id);
    if (old) return this.#view(old);
    const expires = Math.floor(Date.now() / 1000) + SESSION;
    const s = await this.o.stripe.create(id, n.amount, expires).catch((e) => { this.o.log(`Card order failed: ${e.message}`); throw new Refused(503, 'Card payments are not answering. Try again in a moment.'); });
    if (!s.url) throw new Refused(503, 'Card payments are not answering. Try again in a moment.');
    this.store.db.prepare('INSERT OR IGNORE INTO card_orders VALUES (?,?,?,?,?,?,?)').run(id, String(n.amount), n.id, s.id, s.url, expires, 'open');
    return this.#view(this.#row(id)!);
  }
  readonly #asking = new Map<string, Promise<void>>();
  async cardOrder(id: string): Promise<CardOrder> {
    const r = this.#row(id);
    if (!r) throw new Refused(404, 'No such order.');
    if (r.state === 'open' && this.o.stripe) {
      // However often wallets ask, Stripe is asked about an order once at a time.
      if (!this.#asking.has(id)) this.#asking.set(id, this.o.stripe.read(r.session).then((s) => { this.store.db.prepare("UPDATE card_orders SET state=? WHERE id=? AND state='open'").run(s.state, id); })
        .catch((e) => this.o.log(`Card check failed: ${e.message}`)).finally(() => this.#asking.delete(id)));
      await this.#asking.get(id);
    }
    return this.#view(this.#row(id)!);
  }
}
