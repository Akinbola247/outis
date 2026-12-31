// Quick ways to start: free credit, a Google account, or a card. Each gives a balance that spends like any other.
import { commitment, CREDIT_DID, deriveSeed, GatewayError, googleNonce, newSeed, sha256Hex, wirePoint, type CreditInfo, type Note } from '@outis/core';
import type { Engine } from './engine.ts';
import { openGoogle, type Answer } from './google.ts';
import { connectNamed } from './net.ts';
import { fromPassphrase, kept, lock, newPasskey, open, opens, unlock, type Key } from './safe.ts';

/** `google` waits for the sign-in window. `claim` asks the gateway to sign the credit. */
export interface FreeJob { salt: number; amount: string; step: 'google' | 'claim'; login?: string; token?: string; writer?: string; since: number; error?: string }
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
    const old = this.e.state.free, salt = old?.salt ?? this.e.state.nextSalt, login = newSeed().slice(0, 32), writer = newSeed(), nonce = googleNonce(wirePoint(commitment(this.#note(salt, this.offer.free))), sha256Hex(writer));
    this.e.update((s) => { s.free = { salt, amount: this.offer.free, step: 'google', login, writer, since: Date.now() }; s.nextSalt = Math.max(s.nextSalt, salt + 1); s.offered = undefined; });
    connectNamed(); // ready by the time they are back
    if (!openGoogle(this.offer.google!, nonce, login)) openGoogle(this.offer.google!, nonce, login, true); // popup blocked
  }
  cancel() { this.e.update((s) => { s.free = null; }); }
  /** Takes Google's answer if this wallet asked for it. */
  answer = (a: Answer): boolean => {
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
      const { note, full, backup } = await this.e.client.freeCredit(this.#note(f.salt, f.amount), f.token, f.token && f.writer);
      // This browser may know the key already. Then the balance is simply there again, and nobody is asked anything.
      const { safe } = this.e.state, key = backup ? (safe && opens(backup, safe) ? safe : kept(backup)) : undefined, text = key && await open(backup!, key).catch(() => undefined);
      if (text !== undefined) {
        this.e.update((s) => { Object.assign(s, { free: null, google: true, writer: f.writer, later: undefined }); });
        if (note) this.e.addPurse(f.salt, note, 0);
        try { this.#reopen(backup!, text, key!); } catch (e) { this.e.update((s) => { s.notice = (e as Error).message; s.later = true; }); }
        return;
      }
      this.e.update((s) => { s.free = null; if (f.token) Object.assign(s, { google: true, writer: f.writer, later: undefined }); if (full && !backup) s.notice = 'You are signed in. Today’s free credit has all been given out, so add funds or come back tomorrow.'; else if (!note || backup) s.offered = { backup, credited: !!note }; });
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
  // Once a passkey or passphrase has given the key, this browser saves by itself, whenever there is something new to lose.
  /** Backups are on. */
  get on() { return !!(this.e.state.writer && this.e.state.safe); }
  /** Makes the key and saves for the first time. */
  async protect(passphrase?: string) {
    const key = passphrase === undefined ? await newPasskey() : await fromPassphrase(passphrase), replace = this.e.state.fresh;
    this.e.update((s) => { s.safe = { ...key, base: null }; s.fresh = undefined; });
    await this.save(replace).catch(() => this.keep()); // `safe.error` or `offered` says so if it takes more than another try
  }
  #saving: Promise<void> = Promise.resolve(); #timer?: ReturnType<typeof setTimeout>;
  save(replace = false): Promise<void> { const run = this.#saving.then(() => this.#save(replace)); this.#saving = run.catch(() => {}); return run; }
  async #save(replace: boolean): Promise<void> {
    const { safe, writer } = this.e.state;
    if (!safe || !writer) return;
    const mark = this.e.mark(), backup = await lock(this.e.backup(false), safe);
    try {
      const r = await this.e.client.saveBackup({ writer, backup, base: safe.base, replace });
      if (r.saved) return this.e.saved('google', mark, sha256Hex(backup));
      // Another device saved in the meantime, or this account had a backup all along. Take in what it has before replacing it.
      if (!opens(r.current!, safe)) return this.e.update((s) => { s.safe = undefined; s.offered = { backup: r.current }; });
      this.e.restore(await open(r.current!, safe), 'google', sha256Hex(r.current!));
    } catch (e) {
      const signedOut = e instanceof GatewayError && e.status === 401, lasting = !(e instanceof GatewayError) && e instanceof Error && /restoring would replace/.test(e.message);
      if (signedOut || lasting) this.e.update((s) => { if (signedOut) s.writer = undefined; else s.safe!.error = (e as Error).message; });
      throw e;
    }
    return this.#save(false);
  }
  /** Runs after every change. Waits a random while first, so that the time of a backup says little about the time of a deposit. */
  keep = () => {
    if (this.#timer || !this.on || !this.e.unsaved || this.e.state.safe!.error) return;
    this.#timer = setTimeout(() => void this.save().catch(() => {}).finally(() => { this.#timer = undefined; this.keep(); }), 15_000 + Math.random() * 45_000);
  };
  /** Opens the backup that came with the sign-in, and goes on saving with its key. */
  async restore(passphrase?: string) {
    const sealed = this.e.state.offered!.backup!, { key, text } = await unlock(sealed, passphrase);
    this.#reopen(sealed, text, key);
  }
  #reopen(sealed: string, text: string, key: Key) {
    this.e.restore(text, 'google', sha256Hex(sealed), key);
    void this.e.runFunding(); void this.watch();
    void this.e.sync().catch(() => {}); // runs again with the next question
  }
}
