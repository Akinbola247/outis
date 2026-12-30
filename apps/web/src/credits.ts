// Quick ways to start: free credit, a Google account, or a card. Each gives a balance that spends like any other.
import { commitment, CREDIT_DID, deriveSeed, GatewayError, googleNonce, newSeed, wirePoint, type CreditInfo, type Note } from '@outis/core';
import type { Engine } from './engine.ts';
import { openGoogle, type Answer } from './google.ts';
import { seal, unseal } from './seal.ts';

/** `google` waits for the sign-in window. `claim` asks the gateway to sign the credit. */
export interface FreeJob { salt: number; amount: string; step: 'google' | 'claim'; login?: string; token?: string; since: number; error?: string }
export interface CardJob { salt: number; amount: string; id: string; url: string; expires: number; since?: number; hidden?: boolean }
const NONE: CreditInfo = { free: '0', open: false, google: null, card: null };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;

export class Credits {
  constructor(private readonly e: Engine) {}
  /** Comes with the public settings file, so the first screen knows what to offer before the mixnet is up. */
  get offer(): CreditInfo { return this.e.config.credit ?? NONE; }
  // Every credit has its own seed: they share a deposit id, and two notes from one seed would cancel each other out.
  #note(salt: number, amount: string): Note { return { seed: deriveSeed(this.e.state.seed, 'credit', salt), did: CREDIT_DID, index: 0, bal: BigInt(amount) }; }

  // ── Free credit ──
  start() { this.e.update((s) => { s.free = { salt: s.nextSalt++, amount: this.offer.free, step: 'claim', since: Date.now() }; }); void this.run(); }
  signIn() {
    const old = this.e.state.free, salt = old?.salt ?? this.e.state.nextSalt, login = newSeed().slice(0, 32), nonce = googleNonce(wirePoint(commitment(this.#note(salt, this.offer.free))));
    this.e.update((s) => { s.free = { salt, amount: this.offer.free, step: 'google', login, since: Date.now() }; s.nextSalt = Math.max(s.nextSalt, salt + 1); s.offered = undefined; });
    if (!openGoogle(this.offer.google!, nonce, login)) openGoogle(this.offer.google!, nonce, login, true); // popup blocked
  }
  cancel() { this.e.update((s) => { s.free = null; }); }
  /** Takes Google's answer if this wallet asked for it. */
  answer = (a: Answer): boolean => {
    const waiting = this.#logins.get(a.state);
    if (waiting) { this.#logins.delete(a.state); waiting(a.idToken); return true; }
    if (this.e.state.free?.step !== 'google' || this.e.state.free.login !== a.state) return false;
    if (a.idToken) { this.e.update((s) => { Object.assign(s.free!, { step: 'claim', token: a.idToken, since: Date.now() }); }); void this.run(); } else this.cancel();
    return true;
  };
  #running?: Promise<void>;
  /** Finishes a claim that was started, also after a reload. */
  run() { return (this.#running ??= this.#claim().finally(() => { this.#running = undefined; })); }
  async #claim() {
    const f = this.e.state.free;
    if (f?.step !== 'claim') return;
    this.e.update((s) => { s.free!.error = undefined; });
    try {
      const { note, backup } = await this.e.client.freeCredit(this.#note(f.salt, f.amount), f.token);
      this.e.update((s) => { s.free = null; if (f.token) s.google = true; if (!note || backup) s.offered = { backup, credited: !!note }; });
      if (note) this.e.addPurse(f.salt, note, 0);
    } catch (e) {
      const final = e instanceof GatewayError && e.status < 500;
      this.e.update((s) => { if (final) { s.free = null; s.notice = (e as Error).message; } else if (s.free) s.free.error = (e as Error).message; });
    }
  }

  // ── Card ──
  /** Makes the payment page ready, so that paying is one click. */
  async prepareCard(amount: bigint): Promise<CardJob> {
    const ready = this.e.state.cards.find((c) => !c.since && c.amount === String(amount) && c.expires - now() > 1200);
    if (ready) return ready;
    let salt = 0;
    this.e.update((s) => { salt = s.nextSalt++; s.cards = s.cards.filter((c) => c.since || c.expires > now()); });
    const o = await this.e.client.orderCard(this.#note(salt, String(amount))), job: CardJob = { salt, amount: String(amount), id: o.id, url: o.url, expires: o.expires };
    this.e.update((s) => { s.cards.push(job); });
    return job;
  }
  /** The payment page was opened: from now on, watch for the money. Payments are never forgotten, only hidden. */
  opened(id: string) { this.e.update((s) => { Object.assign(s.cards.find((c) => c.id === id)!, { since: Date.now(), hidden: false }); }); void this.watch(); }
  hide(id: string) { this.e.update((s) => { s.cards.find((c) => c.id === id)!.hidden = true; }); }
  #watching = false;
  async watch() {
    if (this.#watching) return;
    this.#watching = true;
    try {
      for (let open; (open = this.e.state.cards.filter((c) => c.since)).length > 0;) {
        for (const c of open) {
          const r = await this.e.client.cardOrder(c.id, this.#note(c.salt, c.amount)).catch(() => null); // asked again below
          if (r?.note) this.e.addPurse(c.salt, r.note, 0);
          if (r && r.state !== 'open') this.e.update((s) => { s.cards = s.cards.filter((x) => x.id !== c.id); if (r.state === 'expired' && !c.hidden) s.notice = 'The card payment was not finished in time. You were not charged.'; });
        }
        await wait(open.some((c) => Date.now() - c.since! < 600_000) ? 2500 : 20_000);
      }
    } finally { this.#watching = false; }
  }

  // ── Backup with the Google account ──
  readonly #logins = new Map<string, (token?: string) => void>();
  /** For when the Google window was closed: the browser does not tell us. */
  cancelLogin() { for (const f of this.#logins.values()) f(); this.#logins.clear(); }
  async save(passphrase: string) {
    const sealed = await seal(this.e.backup(false), passphrase), login = newSeed().slice(0, 32);
    const token = new Promise<string | undefined>((r) => this.#logins.set(login, r));
    if (!openGoogle(this.offer.google!, googleNonce(sealed), login)) throw new Error('Your browser blocked the Google window. Allow it for this site and try again.');
    const t = await token;
    if (!t) throw new Error('Google sign-in was cancelled. Nothing was saved.');
    await this.e.client.saveBackup(sealed, t);
    this.e.saved('google');
  }
  async restore(passphrase: string) {
    this.e.restore(await unseal(this.e.state.offered!.backup!, passphrase), 'google');
    void this.e.runFunding(); void this.watch();
    await this.e.sync();
  }
}
